import { useMemo } from 'react';
import { splitTaskReferences, taskReferenceParts, TASK_REFERENCE_CLASS, TASK_REFERENCE_KEY_CLASS } from '../src/taskReferences';
import './taskReferences.css';

/** Plain text with task identifiers such as LUCI-638 given the shared inline treatment. */
export function TaskReferenceText({ text }: { text: string }) {
  const segments = useMemo(() => splitTaskReferences(text), [text]);
  return <>{segments.map((segment, index) => {
    if (!segment.reference) return segment.text;
    const { key, number } = taskReferenceParts(segment.text);
    return <span key={index} className={TASK_REFERENCE_CLASS}><span className={TASK_REFERENCE_KEY_CLASS}>{key}</span>{number}</span>;
  })}</>;
}
