// Maps browser KeyboardEvent.code values to Windows virtual-key codes (+ "extended key" flag)
// and to X11 keysym names (used by the Linux test backend).
const VK = {
  Backspace: [0x08], Tab: [0x09], Enter: [0x0D], NumpadEnter: [0x0D, 1],
  ShiftLeft: [0xA0], ShiftRight: [0xA1], ControlLeft: [0xA2], ControlRight: [0xA3, 1],
  AltLeft: [0xA4], AltRight: [0xA5, 1], Pause: [0x13], CapsLock: [0x14], Escape: [0x1B], Space: [0x20],
  PageUp: [0x21, 1], PageDown: [0x22, 1], End: [0x23, 1], Home: [0x24, 1],
  ArrowLeft: [0x25, 1], ArrowUp: [0x26, 1], ArrowRight: [0x27, 1], ArrowDown: [0x28, 1],
  PrintScreen: [0x2C, 1], Insert: [0x2D, 1], Delete: [0x2E, 1],
  MetaLeft: [0x5B, 1], MetaRight: [0x5C, 1], OSLeft: [0x5B, 1], OSRight: [0x5C, 1], ContextMenu: [0x5D, 1],
  NumpadMultiply: [0x6A], NumpadAdd: [0x6B], NumpadSubtract: [0x6D], NumpadDecimal: [0x6E], NumpadDivide: [0x6F, 1],
  NumLock: [0x90, 1], ScrollLock: [0x91],
  Semicolon: [0xBA], Equal: [0xBB], Comma: [0xBC], Minus: [0xBD], Period: [0xBE], Slash: [0xBF], Backquote: [0xC0],
  BracketLeft: [0xDB], Backslash: [0xDC], BracketRight: [0xDD], Quote: [0xDE], IntlBackslash: [0xE2],
  AudioVolumeMute: [0xAD, 1], AudioVolumeDown: [0xAE, 1], AudioVolumeUp: [0xAF, 1],
  MediaTrackNext: [0xB0, 1], MediaTrackPrevious: [0xB1, 1], MediaStop: [0xB2, 1], MediaPlayPause: [0xB3, 1],
};
for (let i = 0; i < 26; i++) VK['Key' + String.fromCharCode(65 + i)] = [0x41 + i];
for (let i = 0; i < 10; i++) { VK['Digit' + i] = [0x30 + i]; VK['Numpad' + i] = [0x60 + i]; }
for (let i = 1; i <= 24; i++) VK['F' + i] = [0x6F + i];

const XK = {
  Backspace: 'BackSpace', Tab: 'Tab', Enter: 'Return', NumpadEnter: 'KP_Enter', ShiftLeft: 'Shift_L', ShiftRight: 'Shift_R',
  ControlLeft: 'Control_L', ControlRight: 'Control_R', AltLeft: 'Alt_L', AltRight: 'Alt_R', Pause: 'Pause',
  CapsLock: 'Caps_Lock', Escape: 'Escape', Space: 'space', PageUp: 'Prior', PageDown: 'Next', End: 'End', Home: 'Home',
  ArrowLeft: 'Left', ArrowUp: 'Up', ArrowRight: 'Right', ArrowDown: 'Down', PrintScreen: 'Print', Insert: 'Insert',
  Delete: 'Delete', MetaLeft: 'Super_L', MetaRight: 'Super_R', ContextMenu: 'Menu', NumpadMultiply: 'KP_Multiply',
  NumpadAdd: 'KP_Add', NumpadSubtract: 'KP_Subtract', NumpadDecimal: 'KP_Decimal', NumpadDivide: 'KP_Divide',
  NumLock: 'Num_Lock', ScrollLock: 'Scroll_Lock', Semicolon: 'semicolon', Equal: 'equal', Comma: 'comma', Minus: 'minus',
  Period: 'period', Slash: 'slash', Backquote: 'grave', BracketLeft: 'bracketleft', Backslash: 'backslash',
  BracketRight: 'bracketright', Quote: 'apostrophe',
};
for (let i = 0; i < 26; i++) XK['Key' + String.fromCharCode(65 + i)] = String.fromCharCode(97 + i);
for (let i = 0; i < 10; i++) { XK['Digit' + i] = String(i); XK['Numpad' + i] = 'KP_' + i; }
for (let i = 1; i <= 24; i++) XK['F' + i] = 'F' + i;

// Special key combinations the operator can send from the toolbar (Windows VK sequences).
const COMBOS = {
  win: [0x5B], alttab: [0xA4, 0x09], taskmgr: [0xA2, 0xA0, 0x1B], winr: [0x5B, 0x52], wine: [0x5B, 0x45],
  wind: [0x5B, 0x44], ctrlesc: [0xA2, 0x1B], printscreen: [0x2C], altf4: [0xA4, 0x73], winl: [0x5B, 0x4C],
  copy: [0xA2, 0x43], paste: [0xA2, 0x56], selectall: [0xA2, 0x41], undo: [0xA2, 0x5A], winshifts: [0x5B, 0xA0, 0x53],
};
const EXT = new Set([0x5B, 0x5C, 0x2C, 0xA3, 0xA5]);
const XCOMBOS = {
  win: ['Super_L'], alttab: ['Alt_L', 'Tab'], taskmgr: ['Control_L', 'Shift_L', 'Escape'], winr: ['Super_L', 'r'],
  wine: ['Super_L', 'e'], wind: ['Super_L', 'd'], ctrlesc: ['Control_L', 'Escape'], printscreen: ['Print'],
  altf4: ['Alt_L', 'F4'], winl: ['Super_L', 'l'], copy: ['Control_L', 'c'], paste: ['Control_L', 'v'],
  selectall: ['Control_L', 'a'], undo: ['Control_L', 'z'], winshifts: ['Super_L', 'Shift_L', 's'], cad: ['Control_L', 'Alt_L', 'Delete'],
};

module.exports = { VK, XK, COMBOS, XCOMBOS, EXT };
