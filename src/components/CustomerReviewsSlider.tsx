import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Quote, BadgeCheck, ArrowRight } from "lucide-react";
import type { PublicSocialQuote } from "@/hooks/usePublicStats";

interface CustomerReviewsSliderProps {
  quotes: PublicSocialQuote[];
  activeStores?: number;
  totalSalesRecorded?: number;
}

const getInitials = (author: string, storeType: string) => {
  const source = (author || storeType || "G").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
};

export const CustomerReviewsSlider = ({
  quotes,
  activeStores = 0,
  totalSalesRecorded = 0,
}: CustomerReviewsSliderProps) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const count = quotes.length;
  const safeIndex = count > 0 ? activeIndex % count : 0;

  const goPrev = useCallback(() => {
    if (count <= 1) return;
    setActiveIndex((prev) => (prev - 1 + count) % count);
  }, [count]);

  const goNext = useCallback(() => {
    if (count <= 1) return;
    setActiveIndex((prev) => (prev + 1) % count);
  }, [count]);

  useEffect(() => {
    if (count <= 1 || paused) return;
    const id = window.setInterval(goNext, 6000);
    return () => window.clearInterval(id);
  }, [count, paused, goNext]);

  useEffect(() => {
    if (activeIndex >= count && count > 0) setActiveIndex(0);
  }, [activeIndex, count]);

  if (count === 0) return null;

  return (
    <div
      className="w-full"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      aria-roledescription="carousel"
      aria-label="Verified customer reviews"
    >
      <div className="text-center mb-7 sm:mb-9 max-w-2xl mx-auto">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300 bg-sky-500/10 border border-sky-500/20 px-3 py-1 rounded-full mb-3">
          <BadgeCheck className="h-3.5 w-3.5" /> Verified Customer Review{count > 1 ? "s" : ""}
        </span>
        <h2 className="text-2xl sm:text-3xl font-display font-bold text-foreground mb-2">
          What Store Owners Say
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground">
          {activeStores > 0
            ? `Real feedback from retailers across ${activeStores.toLocaleString()} ${activeStores === 1 ? "store" : "stores"} using GeFlow${
                totalSalesRecorded > 0 ? ` (${totalSalesRecorded.toLocaleString()} completed sales recorded)` : ""
              }.`
            : "Direct, unedited feedback from real founders and retailers using GeFlow."}
        </p>
      </div>

      {/* Responsive sliding track */}
      <div className="relative max-w-3xl mx-auto">
        <div className="overflow-hidden rounded-3xl">
          <div
            className="flex transition-transform duration-500 ease-out"
            style={{ transform: `translateX(-${safeIndex * 100}%)` }}
          >
            {quotes.map((q) => (
              <div key={q.id} className="w-full shrink-0 px-1 sm:px-2">
                <figure className="glass-card card-glow-sky rounded-3xl p-6 sm:p-9 border border-sky-500/20 shadow-md flex flex-col justify-between min-h-[210px]">
                  <div>
                    <Quote className="h-6 w-6 text-sky-500 mb-4 opacity-85" />
                    <blockquote className="text-sm sm:text-base md:text-lg text-foreground leading-relaxed font-medium">
                      &ldquo;{q.quote}&rdquo;
                    </blockquote>
                  </div>
                  <figcaption className="mt-6 pt-5 border-t border-border/60 flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-10 w-10 sm:h-11 sm:w-11 rounded-full bg-gradient-to-br from-sky-500 to-violet-600 text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-sm">
                        {getInitials(q.author, q.storeType)}
                      </div>
                      <div className="min-w-0">
                        {q.author && (
                          <p className="font-bold text-sm sm:text-base text-foreground truncate">
                            {q.author}
                          </p>
                        )}
                        <p className="text-xs sm:text-sm text-muted-foreground truncate">
                          {q.storeType}
                          {q.city ? ` • ${q.city}` : ""}
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full shrink-0">
                      <BadgeCheck className="h-3.5 w-3.5" /> Verified
                    </span>
                  </figcaption>
                </figure>
              </div>
            ))}
          </div>
        </div>

        {/* Navigation Arrows & Dots when multiple reviews exist */}
        {count > 1 && (
          <div className="flex items-center justify-center gap-4 mt-6">
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous review"
              className="h-9 w-9 rounded-full border border-border bg-card hover:bg-muted text-foreground flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2" role="tablist" aria-label="Select review">
              {quotes.map((q, idx) => (
                <button
                  key={q.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === safeIndex}
                  aria-label={`Show review ${idx + 1}`}
                  onClick={() => setActiveIndex(idx)}
                  className={`h-2.5 rounded-full transition-all cursor-pointer ${
                    idx === safeIndex
                      ? "w-7 bg-sky-500"
                      : "w-2.5 bg-border hover:bg-muted-foreground/50"
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={goNext}
              aria-label="Next review"
              className="h-9 w-9 rounded-full border border-border bg-card hover:bg-muted text-foreground flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="mt-5 text-center">
          <Link
            to="/contact"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
          >
            Using GeFlow in your store? Share your review <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
};
