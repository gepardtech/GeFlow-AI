import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Camera,
  CameraOff,
  Keyboard,
  Loader2,
  PackagePlus,
  ScanLine,
  Search,
  ShoppingCart,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { isPathAllowedForRole, type StaffRole } from "@/hooks/useStaffRole";

interface MobileScannerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  staffRole?: StaffRole;
}

interface MatchedProduct {
  id: string;
  name: string;
  internal_sku: string | null;
  barcode: string | null;
  retail_price: number;
  stock_units: number;
  status?: string;
}

type CameraStatus = "idle" | "requesting" | "active" | "denied" | "unsupported" | "error";

export default function MobileScannerModal({
  open,
  onOpenChange,
  staffRole = "owner",
}: MobileScannerModalProps) {
  const navigate = useNavigate();
  const { active } = useActiveBusiness();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("idle");
  const [cameraMessage, setCameraMessage] = useState<string>("");
  const [barcodeDetectorSupported, setBarcodeDetectorSupported] = useState<boolean>(true);
  const [manualCode, setManualCode] = useState("");
  const [detectedCode, setDetectedCode] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [matches, setMatches] = useState<MatchedProduct[]>([]);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            /* ignore stop errors */
          }
        });
      } catch {
        /* ignore */
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        /* ignore */
      }
    }
  }, []);

  const lookupCode = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return;
      setDetectedCode(code);
      setLookingUp(true);
      setLookupError(null);
      setMatches([]);

      try {
        if (!active?.id) {
          setLookupError("Select an active business first to match products, or continue to Inventory.");
          return;
        }

        const { data: sess } = await supabase.auth.getSession();
        const token = sess?.session?.access_token;
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (token) headers.Authorization = `Bearer ${token}`;

        const res = await fetch("/api/mobile-navigation/lookup-barcode", {
          method: "POST",
          headers,
          body: JSON.stringify({ businessId: active.id, code }),
        });

        if (res.ok) {
          const json = await res.json();
          if (json?.success && Array.isArray(json.matches)) {
            setMatches(json.matches);
            return;
          }
        }

        // Fallback direct parameterized Supabase lookup if session uses client auth
        const { data } = await supabase
          .from("products")
          .select("id, name, internal_sku, barcode, retail_price, stock_units, status")
          .eq("business_id", active.id)
          .eq("barcode", code)
          .limit(5);
        setMatches((data as MatchedProduct[]) || []);
      } catch {
        setLookupError("Unable to query inventory right now. You can still search Inventory or POS directly.");
      } finally {
        setLookingUp(false);
      }
    },
    [active?.id]
  );

  // Start rear camera ONLY when modal is open AND user is in camera mode
  useEffect(() => {
    if (!open || mode !== "camera") {
      stopCamera();
      if (!open) {
        setCameraStatus("idle");
        setCameraMessage("");
        setDetectedCode(null);
        setMatches([]);
        setManualCode("");
        setLookupError(null);
      }
      return;
    }

    let cancelled = false;
    const hasMedia =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");

    if (!hasMedia) {
      setCameraStatus("unsupported");
      setCameraMessage("Camera scanning is not supported on this device/browser. Enter the barcode manually below.");
      setBarcodeDetectorSupported(false);
      return;
    }

    const DetectorCtor = typeof window !== "undefined" ? (window as any).BarcodeDetector : undefined;
    const hasDetector = typeof DetectorCtor === "function";
    setBarcodeDetectorSupported(hasDetector);

    const startCamera = async () => {
      setCameraStatus("requesting");
      setCameraMessage("Requesting rear camera permission...");
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraStatus("active");
        setCameraMessage(
          hasDetector
            ? "Align barcode or QR code inside the frame."
            : "Camera active. Automatic barcode decoding is unavailable in this browser — enter the code below to look it up."
        );

        if (hasDetector && videoRef.current) {
          let detector: any = null;
          try {
            detector = new DetectorCtor({
              formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"],
            });
          } catch {
            detector = new DetectorCtor();
          }

          timerRef.current = window.setInterval(async () => {
            if (cancelled || !videoRef.current || videoRef.current.readyState < 2) return;
            try {
              const detected = await detector.detect(videoRef.current);
              const firstValue = detected?.[0]?.rawValue?.trim();
              if (firstValue) {
                stopCamera();
                setManualCode(firstValue);
                lookupCode(firstValue);
              }
            } catch {
              /* ignore per-frame decode misses */
            }
          }, 400);
        }
      } catch (err: any) {
        if (cancelled) return;
        const name = err?.name || "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraStatus("denied");
          setCameraMessage("Camera permission was denied. Enable camera access in browser settings or use manual barcode entry.");
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraStatus("unsupported");
          setCameraMessage("No camera detected on this device. Use manual barcode entry below.");
        } else {
          setCameraStatus("error");
          setCameraMessage("Could not start the camera stream. Use manual barcode entry below.");
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, mode, stopCamera, lookupCode]);

  const canOpenPos = isPathAllowedForRole(staffRole, "/dashboard/pos");
  const canOpenInventory = isPathAllowedForRole(staffRole, "/dashboard/inventory");

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) stopCamera();
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md w-[94vw] rounded-2xl p-4 sm:p-6">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <ScanLine className="h-5 w-5" />
            </div>
            <div className="text-left">
              <DialogTitle>Barcode &amp; QR Scan</DialogTitle>
              <DialogDescription className="text-xs">
                Scan a product barcode with your camera or enter a SKU/barcode manually.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Mode toggle */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-muted/60">
          <button
            type="button"
            onClick={() => setMode("camera")}
            className={`min-h-[40px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              mode === "camera"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Camera className="h-3.5 w-3.5" /> Camera Scan
          </button>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              setMode("manual");
            }}
            className={`min-h-[40px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              mode === "manual"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Keyboard className="h-3.5 w-3.5" /> Manual Entry
          </button>
        </div>

        {/* Camera viewport */}
        {mode === "camera" && (
          <div className="rounded-xl border border-border bg-muted/30 overflow-hidden">
            {cameraStatus === "active" || cameraStatus === "requesting" ? (
              <div className="relative aspect-[4/3] bg-black flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-8 inset-y-8 border-2 border-sky-400/80 rounded-xl pointer-events-none" />
                {cameraStatus === "requesting" && (
                  <div className="absolute inset-0 bg-background/80 flex flex-col items-center justify-center gap-2 p-4 text-center">
                    <Loader2 className="h-6 w-6 animate-spin text-sky-500" />
                    <p className="text-xs text-muted-foreground">{cameraMessage}</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-5 text-center space-y-2">
                <CameraOff className="h-7 w-7 mx-auto text-muted-foreground" />
                <p className="text-xs font-medium text-foreground">
                  {cameraStatus === "denied"
                    ? "Camera Permission Denied"
                    : cameraStatus === "unsupported"
                      ? "Camera Unavailable"
                      : "Camera Stream Stopped"}
                </p>
                <p className="text-[11px] text-muted-foreground">{cameraMessage}</p>
              </div>
            )}
            {cameraStatus === "active" && !barcodeDetectorSupported && (
              <p className="px-3 py-2 text-[11px] text-amber-600 dark:text-amber-400 bg-amber-500/10 border-t border-border">
                {cameraMessage}
              </p>
            )}
          </div>
        )}

        {/* Always-available manual fallback & lookup form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            lookupCode(manualCode);
          }}
          className="space-y-2"
        >
          <Label htmlFor="mobile-scanner-manual-input" className="text-xs font-semibold">
            Barcode or SKU Lookup
          </Label>
          <div className="flex gap-2">
            <Input
              id="mobile-scanner-manual-input"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="e.g. 8901234560123 or SKU-001"
              className="h-11"
            />
            <Button
              type="submit"
              disabled={lookingUp || !manualCode.trim()}
              className="h-11 px-4 bg-sky-500 hover:bg-sky-600 text-white font-semibold shrink-0"
            >
              {lookingUp ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            </Button>
          </div>
        </form>

        {/* Results area — never fabricates a match */}
        {detectedCode && !lookingUp && (
          <div className="rounded-xl border border-border bg-card p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-muted-foreground">
                Code: <span className="font-mono text-foreground">{detectedCode}</span>
              </span>
              <span className="text-[11px] font-semibold">
                {matches.length > 0 ? `${matches.length} Match(es)` : "No Exact Match"}
              </span>
            </div>

            {lookupError && <p className="text-xs text-rose-500">{lookupError}</p>}

            {matches.length > 0 ? (
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {matches.map((m) => (
                  <div
                    key={m.id}
                    className="p-2.5 rounded-lg border border-border/80 bg-muted/30 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-foreground truncate">{m.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        SKU: {m.internal_sku || "—"} • Stock: {m.stock_units}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {canOpenPos && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            stopCamera();
                            onOpenChange(false);
                            navigate(`/dashboard/pos?barcode=${encodeURIComponent(m.barcode || m.internal_sku || detectedCode)}`);
                          }}
                          className="h-8 px-2.5 text-xs bg-sky-500 hover:bg-sky-600 text-white"
                        >
                          <ShoppingCart className="h-3.5 w-3.5 mr-1" /> POS
                        </Button>
                      )}
                      {canOpenInventory && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            stopCamera();
                            onOpenChange(false);
                            navigate(`/dashboard/inventory?search=${encodeURIComponent(m.barcode || m.internal_sku || m.name)}`);
                          }}
                          className="h-8 px-2.5 text-xs"
                        >
                          View
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2 pt-1">
                {canOpenInventory && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      stopCamera();
                      onOpenChange(false);
                      navigate(`/dashboard/inventory?quickAction=add-product&barcode=${encodeURIComponent(detectedCode)}`);
                    }}
                    className="h-9 text-xs flex-1"
                  >
                    <PackagePlus className="h-3.5 w-3.5 mr-1.5" /> Add Product with Barcode
                  </Button>
                )}
                {canOpenPos && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      stopCamera();
                      onOpenChange(false);
                      navigate(`/dashboard/pos?barcode=${encodeURIComponent(detectedCode)}`);
                    }}
                    className="h-9 text-xs flex-1 bg-sky-500 hover:bg-sky-600 text-white"
                  >
                    <ShoppingCart className="h-3.5 w-3.5 mr-1.5" /> Search in POS
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
