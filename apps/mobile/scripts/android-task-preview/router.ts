export function useRouter() {
  return { push: (path: string) => console.log('TASK_PREVIEW_PROFILE', path) };
}
