// Le geste d'arrêt : un bouton qui n'agit qu'après un appui maintenu, pour qu'un téléphone posé sur une table
// ne s'arrête pas d'enregistrer sur un effleurement. Voir DESIGN.md, « Bouton d'enregistrement ».

const MOVE_TOLERANCE_PX = 10;

/** La durée de l'appui, lue dans la feuille de style (--hold-duration) pour que le remplissage et le geste s'accordent. */
function holdDuration(element: HTMLElement): number {
  const declared = getComputedStyle(element).getPropertyValue("--hold-duration").trim();
  const value = Number.parseFloat(declared);
  if (!Number.isFinite(value) || value <= 0) return 1000;
  return declared.endsWith("ms") ? value : value * 1000;
}

/**
 * Appelle onHeld quand le bouton est tenu appuyé toute la durée : au doigt, à la souris, ou avec Entrée ou Espace.
 * Relâcher avant la fin, glisser de plus de 10 px, sortir du bouton ou poser un second doigt annule.
 */
export function onHold(button: HTMLButtonElement, onHeld: () => void): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let origin: { x: number; y: number } | null = null;

  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    origin = null;
    button.classList.remove("is-holding");
  };
  const arm = () => {
    if (timer !== null || button.disabled) return;
    button.classList.add("is-holding");
    timer = setTimeout(() => {
      cancel();
      onHeld();
    }, holdDuration(button));
  };

  button.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) {
      cancel(); // second doigt, bouton droit : ce n'est pas le geste
      return;
    }
    origin = { x: event.clientX, y: event.clientY };
    arm();
  });
  button.addEventListener("pointermove", (event) => {
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_TOLERANCE_PX) cancel();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave", "blur"] as const) button.addEventListener(type, cancel);
  button.addEventListener("contextmenu", (event) => event.preventDefault()); // l'appui long ne doit pas ouvrir de menu

  button.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault(); // pas de clic à l'appui ni de défilement à l'espace
    if (!event.repeat) arm();
  });
  button.addEventListener("keyup", (event) => {
    if (event.key === "Enter" || event.key === " ") cancel();
  });
}
