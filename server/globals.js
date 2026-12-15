/* The game's files hang everything on window.PC, which a Worker does not have. */
globalThis.window = globalThis;
