// A "Más acciones" menu holding one single action is pointless on wide screens:
// that action is drawn directly instead.
export const soloMenuAction = (menu) => (menu.length === 1 ? menu[0] : null);
