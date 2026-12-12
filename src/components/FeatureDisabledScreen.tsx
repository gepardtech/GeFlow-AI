import { Link } from "react-router-dom";
import { ShieldOff, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  pageTitle: string;
}

const FeatureDisabledScreen = ({ pageTitle }: Props) => {
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-2xl border border-border bg-card p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="h-12 w-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
          <ShieldOff className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg sm:text-xl font-bold text-foreground">
            {pageTitle} Temporarily Unavailable
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            This module is currently turned off in platform Feature Control or is not enabled for your active plan tier.
          </p>
        </div>
        <div className="pt-2 flex items-center justify-center gap-2">
          <Button asChild className="cta-btn h-10 px-5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-bold">
            <Link to="/dashboard">
              <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Return to Dashboard
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
};

export default FeatureDisabledScreen;
