'use client';

import { useMemo, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useSearchParams } from 'next/navigation';
import {
  CheckCircle2,
  Loader2,
  MessageCircle,
  Clock,
  BadgeDollarSign,
  Mail,
  Phone,
  Building2,
  Globe,
  UserX,
  MailWarning,
  GaugeCircle,
  Wrench,
  Send,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { PAIN_POINTS, waLink, type PainPoint } from '@/lib/constants';
import { formatNairaRange, formatTurnaround } from '@/lib/format';
import { toast } from 'sonner';

const painIconMap: Record<string, React.ElementType> = {
  UserX,
  MailWarning,
  GaugeCircle,
  BadgeDollarSign,
  Wrench,
  Globe,
};

type Step = 1 | 2 | 3;

export function DiagnosticTool() {
  const [step, setStep] = useState<Step>(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [company, setCompany] = useState('');
  const searchParams = useSearchParams();

  // Pre-select a pain point when navigated with ?issue=<painId>
  useEffect(() => {
    const issue = searchParams.get('issue');
    if (issue && PAIN_POINTS.some((p) => p.id === issue)) {
      setSelected((prev) => (prev.includes(issue) ? prev : [...prev, issue]));
      setStep(1);
    }
  }, [searchParams]);

  const [domain, setDomain] = useState('');
  const [description, setDescription] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const selectedPoints = useMemo(
    () => PAIN_POINTS.filter((p) => selected.includes(p.id)),
    [selected]
  );

  const estimate = useMemo(() => {
    if (selectedPoints.length === 0) return null;
    const maxTurnaround = Math.max(...selectedPoints.map((p) => p.turnaroundHours));
    const requiresAssessment = selectedPoints.some((p) => 'requiresAssessment' in p && p.requiresAssessment);
    const totalMin = selectedPoints.reduce((s, p) => s + p.costMin, 0);
    const totalMax = selectedPoints.reduce((s, p) => s + p.costMax, 0);
    let tier = 'Starter Ops';
    if (requiresAssessment) tier = 'Assessment required';
    else if (totalMax > 100000) tier = 'Enterprise / Fractional CTO';
    else if (totalMax > 40000) tier = 'Managed Growth';
    return {
      turnaround: maxTurnaround,
      costMin: totalMin,
      costMax: totalMax,
      tier,
      requiresAssessment,
    };
  }, [selectedPoints]);

  function togglePain(id: string) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  }

  function next() {
    if (step === 1 && selected.length === 0) {
      toast.error('Select at least one issue so we know what to fix.');
      return;
    }
    setStep((s) => (s < 3 ? ((s + 1) as Step) : s));
  }

  function back() {
    setStep((s) => (s > 1 ? ((s - 1) as Step) : s));
  }

  async function submit() {
    if (!email && !whatsapp) {
      toast.error('Add your email or WhatsApp so we can reach you.');
      return;
    }
    if (!estimate) return;
    setSubmitting(true);

    const painTitles = selectedPoints.map((p) => p.title);
    const payload = {
      source: 'diagnostic' as const,
      pain_points: painTitles,
      company_name: company,
      domain_url: domain,
      description,
      email,
      whatsapp,
      estimated_tier: estimate.tier,
      estimated_cost_min: estimate.costMin,
      estimated_cost_max: estimate.costMax,
      turnaround_hours: estimate.turnaround,
    };

    try {
      // Save through the server-side API so the privileged Supabase
      // credential never reaches the browser and RLS is not bypassed client-side.
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => null);

      if (!response.ok || !result?.success || !result?.leadId) {
        throw new Error(
          result?.error || 'Could not save your request to our database. Please try again.'
        );
      }

      // Only continue to WhatsApp after the server confirms persistence.
      const waText = `Hello HostSuite, I need help with my website.

*Company:* ${company || '—'}
*Domain:* ${domain || '—'}
*Issues:*
${painTitles.map((t) => `• ${t}`).join('\n')}

*Description:* ${description || '—'}
*Assessment:* ${estimate.requiresAssessment ? "A team member needs to review the renewal details before confirming the cost." : "Initial estimate"}
*Estimated Tier:* ${estimate.tier}
*Est. Cost:* ${estimate.requiresAssessment ? "To be confirmed after review" : formatNairaRange(estimate.costMin, estimate.costMax)}
*Est. Turnaround:* ${formatTurnaround(estimate.turnaround)}

*Email:* ${email || '—'}
*WhatsApp:* ${whatsapp || '—'}`;

      window.open(waLink(waText), '_blank', 'noopener,noreferrer');
      setDone(true);
      toast.success('Your request is in. Check WhatsApp to continue the conversation.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not submit. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    setStep(1);
    setSelected([]);
    setCompany('');
    setDomain('');
    setDescription('');
    setEmail('');
    setWhatsapp('');
    setDone(false);
  }

  return (
    <section id="diagnostic" className="relative scroll-mt-20 overflow-hidden bg-[#F5F1E9] pb-16 pt-12 sm:pb-20 sm:pt-16 lg:pb-24 lg:pt-20">
      <div className="pointer-events-none absolute inset-0 opacity-60" aria-hidden>
        <div className="absolute -right-32 -top-32 h-[34rem] w-[34rem] rounded-full bg-[#E8DCCB] blur-3xl" />
        <div className="absolute -left-40 top-1/3 h-[28rem] w-[28rem] rounded-full bg-[#EDE5D9] blur-3xl" />
      </div>
      <div className="relative mx-auto max-w-[1500px] px-5 sm:px-9 lg:px-16 xl:px-24">
        <div className="relative isolate overflow-hidden rounded-[1.75rem] bg-[#17121D] text-white shadow-[0_24px_80px_rgba(25,17,32,0.18)]">
          <img src="https://images.unsplash.com/photo-1521737711867-e3b97375f902?auto=format&fit=crop&w=2000&q=90" alt="A professional team collaborating on a website project" className="absolute inset-0 -z-20 h-full w-full object-cover object-center opacity-45" />
          <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#17121D] via-[#17121D]/90 to-[#17121D]/35" />
          <div className="grid gap-8 px-6 py-10 sm:px-10 sm:py-14 lg:grid-cols-[1fr_0.72fr] lg:items-center lg:gap-14 lg:px-16 lg:py-16">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.17em] text-white/90 backdrop-blur-sm">
                <span className="h-1.5 w-1.5 rounded-full bg-[#B99AD0]" />
                HostSuite by Vobels · Website management
              </span>
              <h2 className="mt-6 max-w-[680px] text-balance font-display text-[clamp(2.8rem,6vw,5.6rem)] font-bold leading-[0.98] tracking-[-0.065em] text-white">
                Your website should work for your business.
              </h2>
              <p className="mt-5 max-w-[560px] text-base leading-7 text-white/75 sm:text-lg">
                Tell us what is happening. We help you understand the problem, the next step and the likely cost.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-white/70">
                <span>Website recovery</span><span className="h-1 w-1 rounded-full bg-white/50" />
                <span>Technical support</span><span className="h-1 w-1 rounded-full bg-white/50" />
                <span>Ongoing care</span>
              </div>
            </div>
            <div className="rounded-2xl border border-white/20 bg-white/[0.96] p-5 text-[#17121D] shadow-2xl shadow-black/20 backdrop-blur-md sm:p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#5D2A86]">Start here</p>
                  <h3 className="mt-2 text-xl font-bold tracking-[-0.04em] sm:text-2xl">What do you need help with?</h3>
                  <p className="mt-1 text-sm leading-6 text-[#69636E]">Choose an issue to begin your website assessment.</p>
                </div>
                <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F1EBF5] text-[#5D2A86] sm:flex">
                  <Wrench className="h-5 w-5" />
                </div>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-2">
                {PAIN_POINTS.slice(0, 4).map((p) => {
                  const Icon = painIconMap[p.icon] ?? Wrench;
                  const active = selected.includes(p.id);
                  return (
                    <button key={p.id} type="button" onClick={() => togglePain(p.id)} className={`flex min-h-[76px] items-center gap-2 rounded-xl border px-3 py-3 text-left text-xs font-semibold leading-5 transition-all ${active ? 'border-[#5D2A86] bg-[#F1EBF5] text-[#5D2A86]' : 'border-[#E7E2E9] bg-white text-[#37313C] hover:border-[#5D2A86]/50 hover:bg-[#FAF8FB]'}`}>
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{p.short}</span>
                      {active && <CheckCircle2 className="ml-auto h-4 w-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
              <button type="button" onClick={() => document.getElementById('diagnostic-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="mt-4 flex min-h-12 w-full items-center justify-center rounded-lg bg-[#5D2A86] px-5 text-sm font-bold text-white transition-colors hover:bg-[#482069]">
                Continue assessment
              </button>
              <p className="mt-3 text-center text-[11px] text-[#77717C]">No technical knowledge needed · Takes a few minutes</p>
            </div>
          </div>
        </div>
        <div id="diagnostic-form" className="scroll-mt-24 pt-10 lg:pt-14">
        {/* Stepper */}
        <div className="mx-auto flex max-w-md items-center justify-between">
          {[
            { n: 1, label: 'Your Issue' },
            { n: 2, label: 'Your Setup' },
            { n: 3, label: 'Your Quote' },
          ].map((s, i) => (
            <div key={s.n} className="flex flex-1 items-center">
              <div className="flex flex-col items-center gap-1.5">
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-semibold transition-all ${
                    step >= s.n
                      ? 'border-[#4A1F6B] bg-[#4A1F6B] text-[#FFFFFF]'
                      : 'border-[#E5DCEC] bg-white text-[#71657B]'
                  }`}
                >
                  {step > s.n ? <CheckCircle2 className="h-5 w-5" /> : s.n}
                </div>
                <span
                  className={`text-[11px] font-medium ${
                    step >= s.n ? 'text-[#281936]' : 'text-[#71657B]'
                  }`}
                >
                  {s.label}
                </span>
              </div>
              {i < 2 && (
                <div className="mx-2 mb-5 h-0.5 flex-1 rounded-full bg-[#E5DCEC]">
                  <div
                    className="h-full rounded-full bg-[#4A1F6B] transition-all duration-500"
                    style={{ width: step > s.n ? '100%' : '0%' }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Card */}
        <div className="mt-7 overflow-hidden rounded-2xl border border-[#E7E1D9] bg-white shadow-[0_18px_55px_rgba(35,25,15,0.08)]">
          <AnimatePresence mode="wait">
            {/* STEP 1 */}
            {step === 1 && !done && (
              <motion.div
                key="step1"
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.3 }}
                className="p-6 sm:p-8"
              >
                <h3 className="font-display text-xl font-semibold text-[#281936]">
                  Select the issues you're currently trying to solve.
                </h3>
                <p className="mt-1 text-sm text-[#71657B]">
                  Choose everything affecting your business. You do not need to know the technical terms.
                </p>
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  {PAIN_POINTS.map((p: PainPoint) => {
                    const Icon = painIconMap[p.icon] ?? Wrench;
                    const active = selected.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => togglePain(p.id)}
                        className={`group relative flex items-start gap-3 rounded-xl border p-4 text-left transition-all ${
                          active
                            ? 'border-[#4A1F6B] bg-[#4A1F6B]/5 ring-1 ring-[#4A1F6B]/30'
                            : 'border-[#E5DCEC] bg-white hover:border-[#4A1F6B]/40 hover:bg-[#F2ECF7]/70'
                        }`}
                      >
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors ${
                            active ? 'bg-[#4A1F6B] text-[#FFFFFF]' : 'bg-[#F2ECF7] text-[#5D2A86]'
                          }`}
                        >
                          <Icon className="h-5 w-5" />
                        </div>
                        <div className="flex-1">
                          <p className="text-sm font-semibold leading-snug text-[#281936]">
                            {p.title}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-[#71657B]">
                            {p.description}
                          </p>
                        </div>
                        {active && (
                          <CheckCircle2 className="absolute right-3 top-3 h-4 w-4 text-[#5D2A86]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}

            {/* STEP 2 */}
            {step === 2 && !done && (
              <motion.div
                key="step2"
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.3 }}
                className="p-6 sm:p-8"
              >
                <h3 className="font-display text-xl font-semibold text-[#281936]">
                  Tell us a little about your business
                </h3>
                <p className="mt-1 text-sm text-[#71657B]">
                  Share whatever details you have. If you are unsure, just tell us what you can.
                </p>

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="diag-company">Company Name</Label>
                    <div className="relative">
                      <Building2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71657B]" />
                      <Input
                        id="diag-company"
                        placeholder="Acme Nigeria Ltd."
                        className="pl-9"
                        value={company}
                        onChange={(e) => setCompany(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="diag-domain">Domain URL</Label>
                    <div className="relative">
                      <Globe className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71657B]" />
                      <Input
                        id="diag-domain"
                        placeholder="company.com.ng"
                        className="pl-9 font-mono-data"
                        value={domain}
                        onChange={(e) => setDomain(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-4 space-y-2">
                  <Label htmlFor="diag-desc">Describe what you need fixed or built</Label>
                  <Textarea
                    id="diag-desc"
                    rows={5}
                    placeholder="e.g. Our developer left and we cannot access cPanel. Emails from info@ourdomain.com are going to spam and we need 10 staff mailboxes set up..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>

                <div className="mt-4 rounded-lg bg-[#F2ECF7] p-3">
                  <p className="text-xs font-medium text-[#71657B]">You selected:</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {selectedPoints.map((p) => (
                      <span
                        key={p.id}
                        className="rounded-full bg-[#4A1F6B]/10 px-2.5 py-1 text-xs font-medium text-[#5D2A86]"
                      >
                        {p.short}
                      </span>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}

            {/* STEP 3 */}
            {step === 3 && !done && (
              <motion.div
                key="step3"
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.3 }}
                className="p-6 sm:p-8"
              >
                <h3 className="font-display text-xl font-semibold text-[#281936]">
                  Your initial estimate and next step
                </h3>
                <p className="mt-1 text-sm text-[#71657B]">
                  Based on what you selected, here is an initial guide. Add your contact details so we can review the situation with you.
                </p>

                {estimate && (
                  <div className="mt-5 grid gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-[#E5DCEC] bg-white p-4">
                      <Clock className="h-5 w-5 text-[#4A1F6B]" />
                      <p className="mt-2 text-xs text-[#71657B]">Est. Turnaround</p>
                      <p className="font-mono-data text-sm font-semibold text-[#281936]">
                        {formatTurnaround(estimate.turnaround)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E5DCEC] bg-white p-4">
                      <BadgeDollarSign className="h-5 w-5 text-[#4A1F6B]" />
                      <p className="mt-2 text-xs text-[#71657B]">{estimate.requiresAssessment ? 'Cost' : 'Est. Cost Range'}</p>
                      <p className="font-mono-data text-sm font-semibold text-[#281936]">
                        {estimate.requiresAssessment ? 'To be confirmed' : formatNairaRange(estimate.costMin, estimate.costMax)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#4A1F6B]/30 bg-[#4A1F6B]/5 p-4">
                      <Sparkles className="h-5 w-5 text-[#5D2A86]" />
                      <p className="mt-2 text-xs text-[#71657B]">{estimate.requiresAssessment ? 'Next step' : 'Recommended Tier'}</p>
                      <p className="font-display text-sm font-semibold text-[#5D2A86]">
                        {estimate.requiresAssessment ? 'Review renewal details' : estimate.tier}
                      </p>
                    </div>
                  </div>
                )}

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="diag-email">Corporate Email</Label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71657B]" />
                      <Input
                        id="diag-email"
                        type="email"
                        placeholder="you@company.com.ng"
                        className="pl-9"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="diag-wa">WhatsApp Number</Label>
                    <div className="relative">
                      <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71657B]" />
                      <Input
                        id="diag-wa"
                        placeholder="234 803 000 0000"
                        className="pl-9"
                        value={whatsapp}
                        onChange={(e) => setWhatsapp(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-start gap-2 rounded-lg bg-[#4A1F6B]/5 p-3 text-xs text-[#4A1F6B]/90">
                  <MessageCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  Submitting opens a WhatsApp chat with our engineers, pre-filled with your diagnostic details.
                </div>
              </motion.div>
            )}

            {/* DONE */}
            {done && (
              <motion.div
                key="done"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex flex-col items-center p-10 text-center"
              >
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-success/10 text-success">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <h3 className="mt-4 font-display text-2xl font-bold text-[#281936]">
                  Your request is in
                </h3>
                <p className="mt-2 max-w-md text-sm text-[#71657B]">
                  We have received your diagnostic details and opened a WhatsApp chat with our engineers. If the chat did not open, tap the button below.
                </p>
                <div className="mt-6 flex flex-col gap-2 sm:flex-row">
                  <Button asChild className="bg-[#4A1F6B] text-[#FFFFFF] hover:bg-[#5D2A86]">
                    <a
                      href={waLink('Hello HostSuite, I just submitted a diagnostic request and would like to continue.')}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="gap-2"
                    >
                      <MessageCircle className="h-4 w-4" /> Open WhatsApp
                    </a>
                  </Button>
                  <Button variant="outline" onClick={reset}>
                    Submit another request
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Footer controls */}
          {!done && (
            <div className="flex items-center justify-between border-t border-[#E5DCEC] bg-[#F7F5F1] px-6 py-4 sm:px-8">
              <Button
                variant="ghost"
                onClick={back}
                disabled={step === 1}
                className="gap-1.5"
              >
                Back
              </Button>
              {step < 3 ? (
                <Button
                  onClick={next}
                  className="bg-[#4A1F6B] text-[#FFFFFF] hover:bg-[#4A1F6B]/90"
                >
                  Continue
                </Button>
              ) : (
                <Button
                  onClick={submit}
                  disabled={submitting}
                  className="bg-[#4A1F6B] text-[#FFFFFF] hover:bg-[#5D2A86]"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <>
                      Submit &amp; Continue on WhatsApp <Send className="h-4 w-4" />
                    </>
                  )}
                </Button>
              )}
            </div>
          )}
        </div>
        </div>
      </div>
    </section>
  );
}
