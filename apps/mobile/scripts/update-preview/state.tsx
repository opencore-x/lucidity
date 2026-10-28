import * as React from 'react';
import { EMPTY_UPDATE_SNAPSHOT, type ComputerUpdateSnapshot } from '../../lib/computer-update-client';
export const PreviewUpdates = React.createContext<ComputerUpdateSnapshot>(EMPTY_UPDATE_SNAPSHOT);
export const useComputerUpdates = () => React.useContext(PreviewUpdates);
