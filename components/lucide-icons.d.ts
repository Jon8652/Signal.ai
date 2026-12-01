// Individual icon entries share the public component type. Importing the barrel
// makes Metro include the entire icon catalog in the mobile release.
declare module 'lucide-react-native/dist/esm/icons/*.js' {
  const Icon: typeof import('lucide-react-native').Lightbulb;
  export default Icon;
}
