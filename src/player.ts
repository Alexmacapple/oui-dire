// Le lecteur possède le choix de piste, la réécoute des incidents et la durée affichée.
// La navigation et le moteur de transcription restent du ressort de l’application.
import { SAMPLE_RATE } from "./audio.ts";
import { element, span } from "./dom.ts";
import { duration, spokenDuration } from "./format.ts";
import { reviewRanges } from "./review.ts";
import { backupWarning, hasDirectAudio, pieceHasDirectAudio, sessionSeconds, sessionState, type Session } from "./sessions.ts";
import { getSession, readBackup, readPieceAudio, wavFile } from "./store.ts";

type PlayerActions = {
  canImport: () => boolean;
  importCopy: (file: File, language: string) => Promise<void>;
  showFailure: (message: string) => void;
};

export function createPlayer({ canImport, importCopy, showFailure }: PlayerActions) {
  const audio = element<HTMLAudioElement>("player-audio");
  const trackChoice = element<HTMLSelectElement>("audio-track");
  const transcribeCopy = element<HTMLButtonElement>("backup-transcribe");
  const position = element<HTMLInputElement>("player-position");

  let audioUrl: string | null = null;
  let current: Session | null = null;

  // Une fermeture invalide aussi les lectures de stockage encore en cours.
  function close(): void {
    current = null;
    releaseAudio();
  }

  function render(session: Session): boolean {
    // Un nouveau texte ne change ni la piste choisie ni la position de lecture.
    const sameAudio = current?.id === session.id && current.pieces.length === session.pieces.length
      && current.pieces.every((previous, index) => {
        const next = session.pieces[index];
        return previous.id === next.id && previous.audioDeleted === next.audioDeleted
          && previous.slices === next.slices && previous.savedSeconds === next.savedSeconds
          && previous.backup?.count === next.backup?.count;
      });
    const selected = trackChoice.value;
    current = session;
    const active = sessionState(session) === "recording";
    const copies = new Set<string>();
    const warnings: string[] = [];
    trackChoice.replaceChildren();
    if (hasDirectAudio(session)) trackChoice.add(new Option("Audio du direct", ""));
    if (!active) session.pieces.forEach((piece, index) => {
      const multiple = session.pieces.length > 1;
      const warning = backupWarning(piece);
      if (warning) warnings.push((multiple ? `Morceau ${index + 1}. ` : "") + warning);
      if (!piece.backup || piece.audioDeleted) return;
      copies.add(piece.id);
      const suffix = multiple ? ` du morceau ${index + 1}` : "";
      trackChoice.add(new Option("Copie de secours" + suffix, piece.id));
    });
    const warning = element("backup-warning");
    warning.hidden = !warnings.length;
    warning.textContent = warnings.join(" ");
    const risk = renderReview(session, copies);
    element("session-risk").hidden = !risk || active;
    element("session-audio").hidden = !trackChoice.length;
    element("backup-section").hidden = !copies.size;
    element("duration-label").textContent = copies.size ? "Durée du direct" : "Durée";
    if (sameAudio && Array.from(trackChoice.options).some((option) => option.value === selected)) {
      trackChoice.value = selected;
      transcribeCopy.disabled = !canImport();
    } else selectTrack(session);
    return risk;
  }

  function releaseAudio(): void {
    audio.pause();
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      audioUrl = null;
      audio.removeAttribute("src");
      audio.load();
    }
  }

  /** Le direct enchaîne les morceaux conservés. Une copie, elle, commence au début de son seul morceau. */
  function renderReview(session: Session, copies: Set<string>): boolean {
    const list = element("review-list");
    list.replaceChildren();
    let directOffset = 0;
    let playable = false;
    session.pieces.forEach((piece, index) => {
      const direct = pieceHasDirectAudio(piece);
      for (const range of reviewRanges(piece)) {
        if (copies.has(piece.id) && piece.backupState === "finalized") trackChoice.value = piece.id;
        const item = document.createElement("li");
        const prefix = (session.pieces.length > 1 ? `Morceau ${index + 1} · ` : "") + (range.to === null ? "À partir de " : "");
        const time = range.to === null ? duration(range.from) : `${duration(range.from)} – ${duration(Math.ceil(range.to))}`;
        const reason = { mute: "Micro muet", silence: "Silence prolongé", gap: "Direct interrompu", away: "Passage en arrière-plan" }[range.reason];
        const stamp = span("review-time", prefix);
        stamp.append(span("figures", time));
        item.append(stamp, span("review-reason", reason));
        const listen = (label: string, track: string, seconds: number) => {
          playable = true;
          const button = document.createElement("button");
          button.type = "button";
          button.className = "button--quiet";
          button.textContent = label;
          button.setAttribute("aria-label", label + " · " + prefix + time);
          button.addEventListener("click", () => {
            if (loadingAudio || trackChoice.disabled || current !== session) return;
            if (trackChoice.value !== track) {
              trackChoice.value = track;
              selectTrack(session);
            }
            void playAudio(Math.max(0, seconds - 2));
            element("player-toggle").focus();
          });
          item.append(button);
        };
        if (direct) listen("Écouter le direct", "", directOffset + Math.min(range.direct, piece.savedSeconds));
        if (copies.has(piece.id)) listen("Écouter la copie", piece.id, range.from);
        list.append(item);
      }
      if (direct) directOffset += piece.savedSeconds;
    });
    element("review-hint").textContent = playable
      ? "Repères approximatifs depuis le début de la prise. La lecture commence un peu avant le passage."
      : "L’audio de ces passages n’est plus disponible. Vérifier le texte avant de le partager.";
    return list.childElementCount > 0;
  }

  function selectTrack(session: Session): void {
    releaseAudio();
    const copy = Boolean(trackChoice.value);
    const seconds = copy ? 0 : sessionSeconds(session);
    position.max = String(Math.floor(seconds));
    position.value = "0";
    position.disabled = copy;
    element("player-total").textContent = copy ? "—" : duration(seconds);
    element("backup-actions").hidden = !copy;
    transcribeCopy.disabled = !canImport();
    renderPlayer();
  }

  trackChoice.addEventListener("change", () => { if (current) selectTrack(current); });
  transcribeCopy.addEventListener("click", async () => {
    const session = current;
    const piece = session?.pieces.find((candidate) => candidate.id === trackChoice.value);
    if (!session || !piece?.backup || !canImport()) return;
    transcribeCopy.disabled = true;
    trackChoice.disabled = true;
    audio.pause();
    const progress = element("backup-progress");
    progress.textContent = "Lecture de la copie…";
    try {
      const blob = await readBackup(session.id, piece);
      if (current !== session || piece.id !== trackChoice.value) return;
      const file = new File([blob], trackChoice.selectedOptions[0].text, { type: blob.type });
      await importCopy(file, session.language);
    } catch {
      showFailure("La copie de secours est incomplète ou indisponible. L’original reste inchangé.");
    } finally {
      progress.textContent = "";
      transcribeCopy.disabled = !canImport();
      trackChoice.disabled = false;
    }
  });

  function renderPlayer(): void {
    const playing = !audio.paused && !audio.ended;
    element("player-label").textContent = playing ? "Pause" : "Lire";
    element("player-icon").setAttribute("d", playing ? "M7 4h4v16H7zM13 4h4v16h-4z" : "M7 4l13 8-13 8z");
    // Certains enregistrements compressés n’annoncent pas leur durée avant la fin de la lecture.
    if (trackChoice.value && audioUrl && Number.isFinite(audio.duration) && audio.duration > 0) {
      position.max = String(Math.floor(audio.duration));
      element("player-total").textContent = duration(audio.duration);
      position.disabled = false;
    }
    const elapsed = Math.floor(audio.currentTime || Number(position.value));
    position.value = String(elapsed);
    element("player-current").textContent = duration(elapsed);
    position.setAttribute("aria-valuetext", `${spokenDuration(elapsed)} sur ${spokenDuration(Number(position.max))}`);
  }

  /** L'audio d'une séance n'est lu dans le stockage qu'à la première demande de lecture : une heure pèse 115 Mo. */
  /** Rend false si, pendant la lecture du stockage, l'écran a changé : l'audio n'est alors ni posé ni lu. */
  async function loadAudio(owner: Session): Promise<boolean> {
    const selected = trackChoice.value;
    const session = await getSession(owner.id);
    if (!session) return false;
    let blob: Blob;
    if (selected) {
      const piece = session.pieces.find((candidate) => candidate.id === selected);
      if (!piece?.backup || piece.audioDeleted) throw new Error("Copie indisponible");
      blob = await readBackup(session.id, piece);
    } else {
      const parts: Int16Array[] = [];
      for (const piece of session.pieces) {
        if (!piece.audioDeleted) parts.push(await readPieceAudio(session.id, piece.id));
      }
      blob = wavFile(parts, SAMPLE_RATE);
    }
    if (current !== owner || selected !== trackChoice.value || audioUrl) return false;
    audioUrl = URL.createObjectURL(blob);
    audio.src = audioUrl;
    audio.currentTime = Number(position.value);
    return true;
  }

  /** vrai pendant la lecture de l'audio dans le stockage : un second appui n'en lance pas une autre */
  let loadingAudio = false;

  async function playAudio(at?: number): Promise<void> {
    if (loadingAudio) return;
    try {
      if (!audioUrl && current) {
        element("player-label").textContent = "Chargement…";
        loadingAudio = true;
        const loaded = await loadAudio(current).finally(() => (loadingAudio = false));
        if (!loaded) return; // l'utilisateur est passé à un autre écran : rien ne part
      }
      if (at !== undefined) {
        audio.currentTime = at;
        await audio.play();
      } else if (audio.paused) await audio.play();
      else audio.pause();
    } catch (error) {
      showFailure(`L'audio n'a pas pu être lu : ${(error as Error).message}`);
    } finally {
      renderPlayer();
    }
  }
  element("player-toggle").addEventListener("click", () => void playAudio());
  position.addEventListener("input", () => {
    if (audioUrl) audio.currentTime = Number(position.value);
    else renderPlayer();
  });
  for (const type of ["play", "pause", "ended", "timeupdate", "durationchange"] as const) audio.addEventListener(type, renderPlayer);

  return { render, close };
}
