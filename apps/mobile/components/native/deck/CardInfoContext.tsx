import { createContext, useContext } from 'react';
export const CardInfoContext = createContext<(() => void) | undefined>(undefined);
export const useCardInfo = () => useContext(CardInfoContext);
