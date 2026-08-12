/**
 * The Projects list, pushed inside the Tasks stack.
 *
 * Same screen as `(projects)/projects.tsx` — expo-router shared routes, so the file is the
 * re-export and the route is what differs. The Tasks screen's shortcut row used to send
 * `/projects`, which resolves to the `(projects)` tab and so SWITCHED tabs instead of pushing:
 * no back button, and Projects has no slot on the bar, so the only way out was the overflow
 * chevron. A copy in this stack pushes over Tasks with a back chevron, the way every other
 * drill-down in the app behaves. Same reason `today.tsx` and `milestones.tsx` sit here.
 */
export { default } from '../(projects)/projects';
