import { useColorScheme } from 'react-native';

// For props that cannot take a className (icons, maps, SVG). Keep in step with global.css.
const light = {
  bg: '#f6f7f9',
  surface: '#ffffff',
  line: '#e4e7ec',
  ink: '#101828',
  accent: '#2554e8',
  muted: '#5d6778',
  success: '#128052',
  warning: '#b56506',
  danger: '#c23030',
};

const dark: typeof light = {
  bg: '#0b0e14',
  surface: '#161b24',
  line: '#2b3341',
  ink: '#f0f3f8',
  accent: '#789aff',
  muted: '#9ca6b8',
  success: '#3dcc8d',
  warning: '#f0b048',
  danger: '#ff7a7a',
};

export function useThemeColors() {
  return useColorScheme() === 'dark' ? dark : light;
}
