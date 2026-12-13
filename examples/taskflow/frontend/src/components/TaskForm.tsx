import { useState } from "react";

import type { TaskInput, TaskPriority } from "../types";

interface TaskFormProps {
  onSave: (input: TaskInput) => Promise<void>;
}

const priorities: TaskPriority[] = ["low", "medium", "high"];

export function TaskForm({ onSave }: TaskFormProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) {
      return;
    }
    setSaving(true);
    try {
      await onSave({ title: title.trim(), description: description.trim(), priority });
      setTitle("");
      setDescription("");
      setPriority("medium");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="task-form" onSubmit={submit}>
      <input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="What needs to be done?"
        maxLength={200}
        aria-label="Task title"
      />
      <textarea
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder="Optional details"
        rows={2}
        aria-label="Task description"
      />
      <div className="form-row">
        <select value={priority} onChange={(event) => setPriority(event.target.value as TaskPriority)}>
          {priorities.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <button type="submit" disabled={saving || !title.trim()}>
          {saving ? "Adding…" : "Add task"}
        </button>
      </div>
    </form>
  );
}
