// Les positions dans le direct et les durées écoulées divergent quand le navigateur cesse de livrer du son.
import { needsReview, SILENCE_ALERT_SECONDS, summarizeTrace, traceOf } from "./trace.ts";
import type { TraceEvent, TraceMark, TracedPiece } from "./trace.ts";

export type ReviewRange = {
  /** Secondes depuis le démarrage du micro, sans confondre temps écoulé et temps enregistré. */
  from: number;
  to: number | null;
  /** Position dans l’audio du direct, relative au morceau. */
  direct: number;
  reason: "silence" | "gap" | "mute" | "away";
};

export function reviewRanges(piece: TracedPiece): ReviewRange[] {
  const events = traceOf(piece).filter((e) => e && Number.isFinite(e.t) && Number.isFinite(e.heard)).sort((a, b) => a.t - b.t);
  if (!events.length) return [];
  const start = events.find((e) => e.kind === "start")?.t ?? piece.startedAt;
  const elapsed = (t: number) => Math.max(0, (t - start) / 1000);
  const ranges: ReviewRange[] = [];
  let silence: TraceMark | undefined;
  let stall: TraceMark | undefined;
  let muted: TraceMark | undefined;
  const add = (event: TraceMark, end: TraceEvent | undefined, reason: "silence" | "gap" | "mute") => {
    const begin = event.since ?? (reason === "silence" ? event.t - SILENCE_ALERT_SECONDS * 1000 : event.t);
    const lead = reason === "silence" ? (event.t - begin) / 1000 : 0;
    ranges.push({
      reason,
      from: elapsed(begin),
      to: end ? elapsed(end.t) : null,
      direct: Math.max(0, event.heard - lead),
    });
  };
  for (const e of events) {
    if (e.kind === "mute") muted ??= e;
    if (muted && (e.kind === "unmute" || e.kind === "stop")) {
      add(muted, e, "mute");
      muted = undefined;
    }
    if (e.kind === "silence") silence = e;
    if (e.kind === "stalled" && e.since !== undefined) stall = e;
    if (silence && (e.kind === "signal" || e.kind === "stop")) {
      add(silence, e, "silence");
      silence = undefined;
    }
    if (stall && (e.kind === "flow" || e.kind === "stop")) {
      add(stall, e, "gap");
      stall = undefined;
    }
  }
  if (muted) add(muted, undefined, "mute");
  if (silence) add(silence, undefined, "silence");
  if (stall) add(stall, undefined, "gap");

  // Un onglet gelé peut n’avoir noté que le départ et le retour. Indiquer alors la fenêtre à vérifier.
  if (events.some((e) => e.kind === "hidden")) {
    const summary = summarizeTrace({ ...piece, segments: [], trace: events });
    for (const a of summary.absences) {
      if (!needsReview(a.missedAudio, a.mutedAudio)) continue;
      const from = elapsed(a.from);
      const to = a.to === null ? null : elapsed(a.to);
      // Le seul contact de deux intervalles ne prouve rien. Mesurer leur durée commune.
      const covered = (reason: ReviewRange["reason"]) => ranges.reduce((sum, range) => {
        if (range.reason !== reason || to === null) return sum;
        return sum + Math.max(0, Math.min(to, range.to ?? to) - Math.max(from, range.from));
      }, 0);
      if (to !== null && !needsReview((a.missedAudio ?? 0) - covered("gap"),
        (a.mutedAudio ?? 0) - covered("silence"))) continue;
      const left = events.find((e) => e.kind === "hidden" && e.t === a.from);
      ranges.push({ reason: "away", from, to, direct: left?.heard ?? 0 });
    }
  }
  // Une coupure signalée par la piste peut aussi produire des zéros ou arrêter les paquets.
  // Regrouper ces indices pour éviter plusieurs invitations à écouter le même passage.
  const merged: ReviewRange[] = [];
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (!last || (last.to !== null && last.to < range.from)) {
      merged.push(range);
      continue;
    }
    last.to = last.to === null || range.to === null ? null : Math.max(last.to, range.to);
    if (range.reason === "mute") last.reason = "mute";
  }
  return merged;
}
