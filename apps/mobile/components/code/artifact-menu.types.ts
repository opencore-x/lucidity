export interface ArtifactMenuProps {
  name: string;
  dark: boolean;
  ready: boolean;
  busy: boolean;
  expanded: boolean;
  onShare: () => void;
  onShowInNotes: () => void;
  onToggleDetails: () => void;
}
