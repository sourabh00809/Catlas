import { useMemo } from "react";

import { highlightCode, languageFromPath } from "../lib/highlight";
import { cn } from "../lib/utils";

/**
 * Read-only code block with IDE-style syntax colours. Language is inferred from
 * the file path (or an explicit language id) and unknown languages fall back to
 * escaped plain text, so a missing grammar never produces broken markup.
 */
export function HighlightedCode({
  code,
  path,
  language,
  className,
}: {
  code: string;
  path?: string | null;
  language?: string | null;
  className?: string;
}) {
  const resolved = useMemo(() => languageFromPath(path, language), [path, language]);
  const html = useMemo(() => highlightCode(code, resolved), [code, resolved]);
  return (
    <pre className={cn("code-block overflow-auto", className)} data-language={resolved ?? "text"}>
      <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
    </pre>
  );
}
