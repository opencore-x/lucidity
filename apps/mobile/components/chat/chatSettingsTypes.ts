export type ChatSettingsMenuProps = {
  label: string;
  scheme: 'light' | 'dark';
  onProfile?: () => void;
  onPrivacy: () => void;
};
