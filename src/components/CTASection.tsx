import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";

const CTASection = () => (
  <section className="py-12 sm:py-16 md:py-20">
    <div className="container mx-auto px-4 sm:px-6">
      <div className="premium-card card-glow-multi relative overflow-hidden rounded-3xl p-6 sm:p-12 md:p-16 text-center border border-sky-500/25 bg-gradient-to-br from-sky-500/15 via-violet-500/12 to-sky-500/10 dark:from-sky-500/10 dark:via-violet-500/10 dark:to-card dark:border-border/80 shadow-xl max-w-5xl mx-auto min-w-0 animate-enter">
        <h2 className="text-2xl sm:text-3xl md:text-4xl font-display font-bold text-foreground mb-3 sm:mb-4">
          Start managing your business smarter today
        </h2>
        <p className="text-muted-foreground max-w-xl mx-auto mb-6 sm:mb-8 text-xs sm:text-sm md:text-base leading-relaxed">
          Join modern businesses streamlining their operations, inventory, and point-of-sale.
        </p>
        <Button
          size="lg"
          className="cta-btn font-semibold px-6 sm:px-8 w-full sm:w-auto rounded-full shadow-lg shadow-sky-500/25 gap-2"
          asChild
        >
          <Link to="/signup">
            Create Free Account <ArrowRight size={16} />
          </Link>
        </Button>
      </div>
    </div>
  </section>
);

export default CTASection;
