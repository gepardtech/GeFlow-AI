import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import Layout from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  ShieldCheck,
  Zap,
  Globe,
  Facebook,
  Instagram,
  Mail,
  Linkedin,
  Github,
  CheckCircle2,
  Lock,
  Cpu,
  Server,
  Sparkles,
  Building2,
  ShoppingBag,
  Store,
  HeartHandshake,
  ExternalLink,
  X,
} from "lucide-react";
import aboutStory from "@/assets/about-story.jpg";
import sgBilal from "@/assets/sg-bilal.jpg";
import {
  getCachedGeneralSettings,
  fetchGeneralSettings,
  AboutPageMember,
} from "@/lib/generalSettingsService";

const PinterestIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 0C5.373 0 0 5.372 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738.098.119.112.224.083.345-.09.376-.293 1.193-.333 1.36-.052.218-.173.265-.4.16-1.499-.698-2.436-2.889-2.436-4.649 0-3.785 2.75-7.262 7.929-7.262 4.163 0 7.398 2.967 7.398 6.931 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.631-2.75-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0z"/>
  </svg>
);

const XIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </svg>
);

const pillars = [
  { Icon: ShieldCheck, title: "Pharmacy Precision", text: "We double-thought the inventory logic specifically for medical stores, where batch tracking and expiry dates are not just features — they are safety requirements." },
  { Icon: Zap, title: "Retail Velocity", text: "Retailers needed a system that wouldn't lag during peak hours. We built our POS terminal on a high-speed data-node architecture to ensure instant billing." },
  { Icon: Globe, title: "Warehouse Scale", text: "For large-scale warehouses, we implemented multi-branch synchronization, allowing global stock visibility from a single administrative hub." },
];

const faqs = [
  { q: "Who founded GeFlow?", a: "GeFlow was founded by SG Bilal under the Gepard Techs ecosystem, with a vision to redefine business operations through intelligent, lightweight cloud architecture." },
  { q: "What industries does GeFlow serve?", a: "We primarily serve pharmacies, retail outlets, supermarkets, warehouses, and small-to-medium enterprises that require precise inventory and sales control." },
  { q: "How secure is the platform?", a: "GeFlow uses end-to-end encryption, role-based access control, and PCI-DSS compliant payment infrastructure to keep your business data fully protected." },
  { q: "Does GeFlow work offline?", a: "Yes. Our POS terminal is designed with offline-first architecture — transactions sync automatically once connectivity is restored." },
  { q: "What is the GeFlow mission?", a: "To empower the next generation of business owners with operational clarity, automated workflows, and real-time financial intelligence." },
  { q: "Can I use my existing hardware?", a: "Absolutely. GeFlow runs on any modern browser and is compatible with standard barcode scanners, receipt printers, and cash drawers." },
  { q: "Is technical support available?", a: "Premium customers receive 24/7 priority support. All users have access to our knowledge base, video tutorials, and community forum." },
];

const About = () => {
  const [members, setMembers] = useState<AboutPageMember[]>(() => {
    const cached = getCachedGeneralSettings();
    if (cached?.about_members && cached.about_members.length > 0) {
      return cached.about_members.filter((m) => m.enabled !== false);
    }
    return [];
  });
  const [selectedMember, setSelectedMember] = useState<AboutPageMember | null>(null);

  useEffect(() => {
    const cached = getCachedGeneralSettings();
    if (cached?.about_members && cached.about_members.length > 0) {
      setMembers(cached.about_members.filter((m) => m.enabled !== false));
    }

    fetchGeneralSettings().then((res) => {
      if (res?.about_members && res.about_members.length > 0) {
        setMembers(res.about_members.filter((m) => m.enabled !== false));
      }
    });

    const handleUpdate = (e: any) => {
      if (e.detail?.about_members) {
        setMembers(e.detail.about_members.filter((m: any) => m.enabled !== false));
      }
    };

    window.addEventListener("geflow:settings-updated", handleUpdate);
    return () => window.removeEventListener("geflow:settings-updated", handleUpdate);
  }, []);

  return (
    <Layout>
      {/* Hero */}
      <section className="pt-12 pb-14 text-center">
        <div className="container mx-auto px-4 max-w-4xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-[11px] font-bold tracking-widest uppercase mb-5">
            <Sparkles className="w-3.5 h-3.5" />
            About GeFlow • Our Engineering Mission
          </div>
          <h1 className="text-4xl md:text-5xl lg:text-6xl font-bold mb-5 leading-tight tracking-tight">
            The Central Operating System for <br/>
            <span className="text-primary bg-clip-text text-transparent bg-gradient-to-r from-sky-500 to-teal-500">
              High-Velocity Commerce
            </span>
          </h1>
          <p className="text-muted-foreground text-base md:text-lg max-w-2xl mx-auto leading-relaxed">
            GeFlow is an intelligent, offline-first operating system designed for pharmacies, retail networks, supermarkets, and modern warehouses. Built for microsecond latency and zero downtime.
          </p>
        </div>
      </section>

      {/* Operational Highlights Ticker */}
      <section className="border-y border-border py-8 bg-card/60">
        <div className="container mx-auto px-4 max-w-6xl">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-5 text-center">
            <div className="glass-card card-glow-sky p-4 rounded-2xl animate-enter stagger-1">
              <p className="text-3xl md:text-4xl font-black text-foreground tracking-tight">$1.2B+</p>
              <p className="text-[11px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400 mt-1">Processed Volume</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Across retail &amp; medical nodes</p>
            </div>
            <div className="glass-card card-glow-emerald p-4 rounded-2xl animate-enter stagger-2">
              <p className="text-3xl md:text-4xl font-black text-foreground tracking-tight">10,000+</p>
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mt-1">Active Terminals</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Offline-first cloud synced</p>
            </div>
            <div className="glass-card card-glow-violet p-4 rounded-2xl animate-enter stagger-3">
              <p className="text-3xl md:text-4xl font-black text-foreground tracking-tight">99.999%</p>
              <p className="text-[11px] font-bold uppercase tracking-wider text-violet-600 dark:text-violet-400 mt-1">Guaranteed Uptime</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">High-availability cluster SLA</p>
            </div>
            <div className="glass-card card-glow-amber p-4 rounded-2xl animate-enter stagger-4">
              <p className="text-3xl md:text-4xl font-black text-foreground tracking-tight">28+</p>
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 mt-1">Global Regions</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Multi-currency &amp; tax compliance</p>
            </div>
          </div>
        </div>
      </section>

      {/* Our Story */}
      <section className="py-14 bg-muted/30">
        <div className="container mx-auto px-4 max-w-5xl grid md:grid-cols-2 gap-10 items-center">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-600 uppercase tracking-widest mb-3">
              <Building2 className="h-3.5 w-3.5" />
              Origins &amp; Vision
            </div>
            <h2 className="text-2xl md:text-3xl font-bold mb-4 text-foreground">Why We Founded GeFlow</h2>
            <p className="text-muted-foreground text-sm leading-relaxed mb-4">
              The journey began inside <span className="text-foreground font-semibold">Gepard Techs</span>, observing frontline entrepreneurs wrestling with fragmented legacy tools, fragile network outages, and desynchronized stock counts.
            </p>
            <p className="text-muted-foreground text-sm leading-relaxed mb-6">
              We engineered GeFlow from scratch with an offline-first distributed data model. Pharmacies can dispense life-saving medication and grocery chains can process transactions during network dropouts, with instant cryptographic reconciliation the moment connectivity returns.
            </p>
            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-border">
              <div>
                <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  Zero Stoppages
                </p>
                <p className="text-[11px] text-muted-foreground mt-0.5">Never lose a sale to internet dropouts</p>
              </div>
              <div>
                <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  Bank-Grade Vault
                </p>
                <p className="text-[11px] text-muted-foreground mt-0.5">AES-256 data protection standard</p>
              </div>
            </div>
          </div>
          <div className="premium-card card-glow-sky animate-float overflow-hidden aspect-video shadow-xl rounded-2xl border border-sky-500/25">
            <img src={aboutStory} alt="GeFlow team building modern business operating system" loading="lazy" width={1280} height={896} className="w-full h-full object-cover" />
          </div>
        </div>
      </section>

      {/* Core Engineering Pillars */}
      <section className="py-16">
        <div className="container mx-auto px-4 max-w-6xl text-center">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-600 uppercase tracking-widest mb-3">
            <Cpu className="h-3.5 w-3.5" />
            Architectural Philosophy
          </div>
          <h2 className="text-3xl font-bold mb-3 text-foreground">Built for Mission-Critical Reliability</h2>
          <p className="text-muted-foreground text-sm max-w-xl mx-auto mb-10">Resolving the friction points of modern commerce with purpose-built software.</p>
          <div className="grid md:grid-cols-3 gap-6">
            {pillars.map(({ Icon, title, text }, idx) => {
              const glows = ["card-glow-emerald", "card-glow-sky", "card-glow-violet"];
              return (
              <div key={title} className={`group premium-card ${glows[idx % glows.length]} p-7 text-left rounded-2xl border border-border bg-card animate-enter stagger-${idx + 1}`}>
                <div className="h-11 w-11 rounded-xl bg-sky-500/10 flex items-center justify-center mb-5 text-sky-600 dark:text-sky-400 group-hover:bg-sky-500 group-hover:text-white group-hover:scale-110 transition-all duration-300">
                  <Icon className="h-6 w-6" />
                </div>
                <h3 className="font-bold text-base mb-2 text-foreground">{title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{text}</p>
              </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Industry Verticals Section */}
      <section className="py-16 bg-muted/40 border-y border-border">
        <div className="container mx-auto px-4 max-w-6xl">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-primary uppercase tracking-widest mb-3">
              <Store className="h-3.5 w-3.5" />
              Tailored Commerce
            </div>
            <h2 className="text-3xl font-bold text-foreground">Specialized Engines for Every Trade</h2>
            <p className="text-sm text-muted-foreground mt-2">
              Every vertical requires custom workflows. GeFlow is crafted to match the exact mechanics of your business sector.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="group glass-card card-glow-emerald p-6 rounded-2xl animate-enter stagger-1">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center mb-4 transition-transform duration-300 group-hover:scale-110">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h4 className="font-bold text-sm text-foreground">Pharmacies &amp; Clinics</h4>
              <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
                Batch number tracking, automated expiration warnings, prescription tagging, and medicine substitute search.
              </p>
            </div>

            <div className="group glass-card card-glow-sky p-6 rounded-2xl animate-enter stagger-2">
              <div className="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-600 flex items-center justify-center mb-4 transition-transform duration-300 group-hover:scale-110">
                <Zap className="h-5 w-5" />
              </div>
              <h4 className="font-bold text-sm text-foreground">Supermarkets &amp; Groceries</h4>
              <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
                Sub-second barcode scans, weight scale integration, combo discounts, and multi-cashier split shifts.
              </p>
            </div>

            <div className="group glass-card card-glow-indigo p-6 rounded-2xl animate-enter stagger-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center mb-4 transition-transform duration-300 group-hover:scale-110">
                <ShoppingBag className="h-5 w-5" />
              </div>
              <h4 className="font-bold text-sm text-foreground">Fashion &amp; Boutiques</h4>
              <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
                Multi-variant size and color matrix, loyalty rewards, thermal tag printing, and returns management.
              </p>
            </div>

            <div className="group glass-card card-glow-amber p-6 rounded-2xl animate-enter stagger-4">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center mb-4 transition-transform duration-300 group-hover:scale-110">
                <Server className="h-5 w-5" />
              </div>
              <h4 className="font-bold text-sm text-foreground">Wholesale &amp; Warehouses</h4>
              <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
                Tiered bulk volume pricing, multi-depot stock routing, purchase orders, and supplier credit balance ledgers.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Leadership & Team */}
      <section className="py-16 bg-muted/40">
        <div className="container mx-auto px-4 max-w-5xl text-center">
          <h2 className="text-3xl font-bold mb-3">Leadership &amp; Team</h2>
          <p className="text-muted-foreground text-sm mb-10">The visionary minds at Gepard Techs bringing you the future of business operations.</p>
          
          <div className="flex flex-wrap justify-center gap-8">
            {members.length > 0 ? (
              members.map((member) => {
                const img = member.image_url || member.imageUrl || sgBilal;
                const soc = member.social_links || member.socialLinks || {};
                const xLink = soc.x || soc.twitter;

                return (
                  <div
                    key={member.id}
                    onClick={() => setSelectedMember(member)}
                    className="premium-card card-glow-multi p-8 w-full max-w-sm flex flex-col items-center cursor-pointer group animate-enter"
                  >
                    <div className="h-28 w-28 rounded-2xl overflow-hidden mb-5 ring-4 ring-sky-500/25 shadow-lg shadow-sky-500/20 bg-muted flex items-center justify-center animate-float-soft group-hover:ring-violet-500/40 group-hover:shadow-violet-500/30 transition-all duration-300">
                      <img
                        src={img}
                        alt={member.name}
                        loading="lazy"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = sgBilal;
                        }}
                      />
                    </div>
                    <h3 className="font-bold text-lg group-hover:text-primary transition-colors">{member.name}</h3>
                    <p className="text-[10px] font-bold tracking-wider text-primary mb-3 uppercase">{member.role}</p>
                    <p className="text-sm text-muted-foreground leading-relaxed mb-5 text-center line-clamp-3">
                      {member.bio}
                    </p>
                    <span className="text-[11px] font-semibold text-primary/80 group-hover:text-primary flex items-center gap-1 mb-4">
                      View Profile &amp; Links <ExternalLink className="w-3 h-3" />
                    </span>
                    <div className="flex justify-center gap-2 mt-auto flex-wrap" onClick={(e) => e.stopPropagation()}>
                      {soc.facebook && (
                        <a href={soc.facebook} target="_blank" rel="noopener noreferrer" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                          <Facebook size={15} />
                        </a>
                      )}
                      {soc.instagram && (
                        <a href={soc.instagram} target="_blank" rel="noopener noreferrer" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                          <Instagram size={15} />
                        </a>
                      )}
                      {xLink && (
                        <a href={xLink} target="_blank" rel="noopener noreferrer" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                          <XIcon size={14} />
                        </a>
                      )}
                      {soc.linkedin && (
                        <a href={soc.linkedin} target="_blank" rel="noopener noreferrer" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                          <Linkedin size={15} />
                        </a>
                      )}
                      {soc.github && (
                        <a href={soc.github} target="_blank" rel="noopener noreferrer" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                          <Github size={15} />
                        </a>
                      )}
                      {soc.pinterest && (
                        <a href={soc.pinterest} target="_blank" rel="noopener noreferrer" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                          <PinterestIcon size={15} />
                        </a>
                      )}
                      {soc.email && (
                        <a href={soc.email.startsWith("mailto:") ? soc.email : `mailto:${soc.email}`} className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                          <Mail size={15} />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="premium-card card-glow-multi p-8 max-w-md mx-auto animate-enter">
                <div className="h-28 w-28 rounded-2xl overflow-hidden mx-auto mb-5 ring-4 ring-sky-500/25 shadow-lg shadow-sky-500/20 animate-float-soft">
                  <img src={sgBilal} alt="SG Bilal — Chairman & CEO of Gepard Techs" loading="lazy" width={768} height={768} className="w-full h-full object-cover" />
                </div>
                <h3 className="font-bold text-lg">SG Bilal</h3>
                <p className="text-[10px] font-bold tracking-wider text-primary mb-4">CHAIRMAN &amp; CEO</p>
                <p className="text-sm text-muted-foreground leading-relaxed mb-5">
                  Founder of <span className="text-foreground font-semibold">Gepard Techs</span> — the parent ecosystem behind GeFlow — SG Bilal is a full-stack developer and applied AI specialist. He architected GeFlow's real-time POS, inventory, and analytics engine to give pharmacies, retailers, and warehouses an intelligent operating system built for the AI era.
                </p>
                <div className="flex justify-center gap-2">
                  <a href="https://web.facebook.com/gepardweb/" target="_blank" rel="noopener noreferrer" aria-label="Facebook" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                    <Facebook size={15} />
                  </a>
                  <a href="https://www.instagram.com/gepardweb/" target="_blank" rel="noopener noreferrer" aria-label="Instagram" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                    <Instagram size={15} />
                  </a>
                  <a href="https://www.pinterest.com/gepardwebs" target="_blank" rel="noopener noreferrer" aria-label="Pinterest" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                    <PinterestIcon size={15} />
                  </a>
                  <a href="mailto:gepardwebs@gmail.com" aria-label="Email" className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:bg-primary hover:text-primary-foreground hover:scale-110 transition-all">
                    <Mail size={15} />
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-16">
        <div className="container mx-auto px-4 max-w-3xl">
          <div className="text-center mb-10">
            <h2 className="text-3xl font-bold mb-3">Frequently Asked Questions</h2>
            <p className="text-muted-foreground text-sm">Detailed answers about our platform architecture and vision.</p>
          </div>
          <Accordion type="single" collapsible className="space-y-3">
            {faqs.map((f, i) => (
              <AccordionItem key={i} value={`f${i}`} className="premium-card px-5 border-0">
                <AccordionTrigger className="font-bold text-sm text-left hover:no-underline">{f.q}</AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground leading-relaxed">{f.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      {/* CTA */}
      <section className="pb-16">
        <div className="container mx-auto px-4 max-w-4xl">
          <div className="premium-card card-glow-multi p-10 md:p-14 text-center bg-gradient-to-br from-sky-500/10 to-violet-500/10">
            <h2 className="text-3xl md:text-4xl font-bold mb-4">Ready to Scale with Intelligence?</h2>
            <p className="text-muted-foreground text-sm mb-7 max-w-md mx-auto">
              Join the Gepard Techs ecosystem today and transform your operational data into a strategic asset.
            </p>
            <div className="flex flex-wrap gap-3 justify-center">
              <Button asChild className="cta-btn rounded-full px-7 h-12 text-xs font-bold tracking-wider">
                <Link to="/signup">CREATE WORKSPACE</Link>
              </Button>
              <Button asChild variant="outline" className="cta-btn-outline rounded-full px-7 h-12 text-xs font-bold tracking-wider border-2">
                <Link to="/features">VIEW FEATURE MATRIX</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>
      {/* Member Profile Dialog */}
      <Dialog open={!!selectedMember} onOpenChange={(open) => !open && setSelectedMember(null)}>
        <DialogContent className="max-w-md p-0 overflow-hidden rounded-3xl border border-border/80 bg-card shadow-2xl animate-in zoom-in-95 duration-200">
          {selectedMember && (
            <div>
              <div className="relative h-48 bg-gradient-to-br from-primary/20 via-sky-500/10 to-muted flex items-center justify-center p-6 border-b border-border/60">
                <div className="w-28 h-28 rounded-2xl overflow-hidden ring-4 ring-background shadow-xl bg-card animate-float-soft">
                  <img
                    src={selectedMember.image_url || selectedMember.imageUrl || sgBilal}
                    alt={selectedMember.name}
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      (e.target as HTMLImageElement).src = sgBilal;
                    }}
                  />
                </div>
              </div>
              <div className="p-6 text-center space-y-3">
                <div>
                  <h3 className="text-xl font-black text-foreground">{selectedMember.name}</h3>
                  <p className="text-xs font-bold text-primary tracking-wider uppercase mt-0.5">{selectedMember.role}</p>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed text-left bg-muted/30 p-3.5 rounded-xl border border-border/50">
                  {selectedMember.bio || "Key leadership driving technical excellence and ecosystem innovation at Gepard Techs."}
                </p>

                <div className="pt-2 border-t border-border/60">
                  <span className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase block mb-3">Connect &amp; Follow</span>
                  <div className="flex flex-wrap justify-center gap-2">
                    {(() => {
                      const soc = selectedMember.social_links || selectedMember.socialLinks || {};
                      const xLink = soc.x || soc.twitter;
                      return (
                        <>
                          {soc.facebook && (
                            <a href={soc.facebook} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-muted hover:bg-primary hover:text-primary-foreground flex items-center gap-1.5 text-xs font-semibold transition-all">
                              <Facebook size={14} /> Facebook
                            </a>
                          )}
                          {soc.instagram && (
                            <a href={soc.instagram} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-muted hover:bg-primary hover:text-primary-foreground flex items-center gap-1.5 text-xs font-semibold transition-all">
                              <Instagram size={14} /> Instagram
                            </a>
                          )}
                          {xLink && (
                            <a href={xLink} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-muted hover:bg-primary hover:text-primary-foreground flex items-center gap-1.5 text-xs font-semibold transition-all">
                              <XIcon size={13} /> X / Twitter
                            </a>
                          )}
                          {soc.linkedin && (
                            <a href={soc.linkedin} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-muted hover:bg-primary hover:text-primary-foreground flex items-center gap-1.5 text-xs font-semibold transition-all">
                              <Linkedin size={14} /> LinkedIn
                            </a>
                          )}
                          {soc.github && (
                            <a href={soc.github} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-muted hover:bg-primary hover:text-primary-foreground flex items-center gap-1.5 text-xs font-semibold transition-all">
                              <Github size={14} /> GitHub
                            </a>
                          )}
                          {soc.pinterest && (
                            <a href={soc.pinterest} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-xl bg-muted hover:bg-primary hover:text-primary-foreground flex items-center gap-1.5 text-xs font-semibold transition-all">
                              <PinterestIcon size={14} /> Pinterest
                            </a>
                          )}
                          {soc.email && (
                            <a href={soc.email.startsWith("mailto:") ? soc.email : `mailto:${soc.email}`} className="px-3 py-1.5 rounded-xl bg-muted hover:bg-primary hover:text-primary-foreground flex items-center gap-1.5 text-xs font-semibold transition-all">
                              <Mail size={14} /> Email
                            </a>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Layout>
  );
};

export default About;
