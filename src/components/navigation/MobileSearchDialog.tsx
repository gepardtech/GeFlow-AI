import { useNavigate } from "react-router-dom";
import { Search, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

export interface SearchResultEntry {
  label: string;
  sub: string;
  to: string;
  badge?: string;
}

interface MobileSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isPathAdmin: boolean;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  searchResults: SearchResultEntry[];
}

export default function MobileSearchDialog({
  open,
  onOpenChange,
  isPathAdmin,
  searchQuery,
  onSearchQueryChange,
  searchResults,
}: MobileSearchDialogProps) {
  const navigate = useNavigate();

  const handleSelect = (to: string) => {
    navigate(to);
    onOpenChange(false);
    onSearchQueryChange("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md w-[94vw] top-[12%] translate-y-0 rounded-2xl p-4">
        <DialogHeader className="text-left">
          <DialogTitle className="text-sm font-bold">
            {isPathAdmin ? "Search Admin Workspace" : "Search Workspace"}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isPathAdmin
              ? "Find admin pages, categories, businesses, or settings."
              : "Find pages, categories, stores, POS, or inventory."}
          </DialogDescription>
        </DialogHeader>

        <div className="relative mt-1">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            autoFocus
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searchResults.length > 0) {
                handleSelect(searchResults[0].to);
              }
            }}
            placeholder={
              isPathAdmin
                ? "Search categories, businesses, users, settings..."
                : "Search products, categories, pos, orders..."
            }
            className="w-full h-11 pl-9 pr-9 bg-muted/40 border border-border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="max-h-64 overflow-y-auto divide-y divide-border/50 mt-2">
          {searchQuery.trim().length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              Type to search pages, stores, or quick shortcuts.
            </p>
          ) : searchResults.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              No results found for "{searchQuery}".
            </p>
          ) : (
            searchResults.map((r, idx) => (
              <button
                key={`${r.to}-${idx}`}
                type="button"
                onClick={() => handleSelect(r.to)}
                className="w-full min-h-[44px] flex items-center justify-between py-2.5 px-2 hover:bg-muted/60 rounded-lg text-left transition-colors cursor-pointer"
              >
                <div className="min-w-0 pr-2">
                  <p className="text-xs font-bold text-foreground truncate">{r.label}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{r.sub}</p>
                </div>
                {r.badge && (
                  <span className="text-[9px] font-mono font-bold tracking-wider px-2 py-0.5 rounded-full bg-primary/10 text-primary shrink-0">
                    {r.badge}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
