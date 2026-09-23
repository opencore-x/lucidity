/** The approved task detail surfaces; kept local so other Android screens don't change. */
export const TASK_SHEET_COLORS = {
  dark: {
    background: '#1C1C1E',
    foreground: '#FFFFFF',
    muted: '#B1B1B3',
    card: '#2C2C2E',
    separator: '#343437',
    green: '#76D88F',
  },
  light: {
    background: '#F2F2F4',
    foreground: '#1C1C1E',
    muted: '#646466',
    card: '#FFFFFF',
    separator: '#DDDEE2',
    green: '#216E39',
  },
} as const;
