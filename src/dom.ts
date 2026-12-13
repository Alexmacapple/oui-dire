export function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`élément #${id} absent de la page`);
  return found as T;
}

export function span(className: string, text: string): HTMLSpanElement {
  const node = document.createElement("span");
  if (className) node.className = className;
  node.textContent = text;
  return node;
}
