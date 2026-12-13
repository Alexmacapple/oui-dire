// Le serveur et Playwright doivent toujours travailler sur les mêmes origines.
export const ISOLATED_PORT = Number(process.env.OUI_DIRE_PORT_ISOLE ?? 8791);
export const PLAIN_PORT = Number(process.env.OUI_DIRE_PORT_SIMPLE ?? 8792);
export const ISOLATED = `http://127.0.0.1:${ISOLATED_PORT}/oui-dire/`;
export const PLAIN = `http://127.0.0.1:${PLAIN_PORT}/oui-dire/`;
