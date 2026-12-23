import { useMemo } from 'react';
import { splitTaskReferences, TASK_REFERENCE_CLASS } from '../src/taskReferences';
import './taskReferences.css';

/** Plain text with task identifiers such as LUCI-638 given the shared inline treatment. */
export function TaskReferenceText({ text }: { text: string }) {
  const segments = useMemo(() => splitTaskReferences(text), [text]);
  return <>{segments.map((segment, index) => segment.reference
    ? <span key={index} className={TASK_REFERENCE_CLASS}>{segment.text}</span>
    : segment.text)}</>;
}
