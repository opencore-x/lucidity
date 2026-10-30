import { createContext, useContext } from 'react';

/** Tile geometry supplied by the wide dashboard. Phone cards keep their existing layout. */
export const DeckCardLayout = createContext<{ width: number; height: number } | null>(null);
export const useDeckCardLayout = () => useContext(DeckCardLayout);
