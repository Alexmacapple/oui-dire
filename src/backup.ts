// Deux consommateurs du même flux. L’encodeur du navigateur peut encore recevoir le micro quand le
// contexte Web Audio du direct est suspendu. Un fragment non vide ne prouve pas qu’il contient de la parole.
import { saveBackup } from "./store.ts";

export type BackupState = "starting" | "saving" | "failed";

export class AudioBackup {
  private recorder: MediaRecorder | null = null;
  private pending = Promise.resolve();
  private resolveStop!: () => void;
  private readonly stopped = new Promise<void>((resolve) => { this.resolveStop = resolve; });
  private closing = false;
  private pendingBytes = 0;
  private index = 0;
  private lastSaved = 0;
  state: BackupState = "starting";

  start(stream: MediaStream, sessionId: string, pieceId: string, notify: () => void): void {
    const fail = () => {
      if (this.state === "failed") return;
      this.state = "failed";
      this.stopEncoder();
      notify();
    };
    try {
      const recorder = new MediaRecorder(stream);
      this.recorder = recorder;
      recorder.onerror = fail;
      recorder.onstop = () => {
        if (!this.closing) fail();
        this.resolveStop();
      };
      recorder.ondataavailable = ({ data }) => {
        if (this.state === "failed" || !data.size) return;
        // Stockage bloqué : sacrifier le secours avant de saturer la mémoire du direct.
        if (this.pendingBytes + data.size > 32 * 1024 * 1024) return fail();
        this.pendingBytes += data.size;
        const index = this.index++;
        this.pending = this.pending.then(async () => {
          if (this.state === "failed") return;
          const bytes = await data.arrayBuffer();
          await saveBackup(sessionId, pieceId, index, data.type || recorder.mimeType, bytes);
          this.lastSaved = Date.now();
          if (this.state === "starting") {
            this.state = "saving";
            notify();
          }
        }).catch(fail).finally(() => { this.pendingBytes -= data.size; });
      };
      recorder.start(3000);
    } catch {
      fail();
      this.resolveStop();
    }
  }

  /** Ne retenir le micro après un gel du direct que si le secours écrit encore. */
  progressing(now: number): boolean {
    return this.state === "saving" && this.recorder?.state === "recording" && now - this.lastSaved < 10_000;
  }

  private stopEncoder(): void {
    try {
      if (this.recorder?.state === "recording") this.recorder.stop();
    } catch {
      this.state = "failed";
      this.resolveStop();
    }
  }

  async stop(): Promise<void> {
    this.closing = true;
    this.stopEncoder();
    // Le dernier fragment précède l’événement stop. Une panne de l’encodeur ne doit pas retenir le verrou.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => { this.state = "failed"; resolve(); }, 6000);
    });
    try {
      await Promise.race([this.stopped.then(() => this.pending), timeout]);
      if (!this.lastSaved) this.state = "failed";
    } finally {
      clearTimeout(timer);
    }
  }
}
