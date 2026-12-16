// Also loaded directly by the standalone coordinator. Keep this module dependency-free.
const fields = ["author", "title", "repo", "branch"] as const;

interface ReviewRequest {
  readonly author: string | null;
  readonly title: string;
  readonly repo: string;
  readonly sourceBranch: string | null;
  readonly number: number;
}

export function compileMyWorkExclusions(lines: readonly string[]) {
  const rules = lines.flatMap((line) => {
    const label = line.trim();
    const rule = label.toLowerCase();
    const field = rule.startsWith("pr:")
      ? ("pr" as const)
      : fields.find((name) => rule.startsWith(name + ":"));
    const text = field === undefined ? rule : rule.slice(field.length + 1).trim();
    return text === "" ? [] : [{ field, text, label }];
  });
  function match(pr: ReviewRequest): string | undefined {
    if (!rules.length) return undefined;
    const values = {
      author: pr.author?.toLowerCase() ?? "",
      title: pr.title.replace(/\s+/g, " ").trim().toLowerCase(),
      repo: pr.repo.toLowerCase(),
      branch: pr.sourceBranch?.toLowerCase() ?? "",
    };
    return rules.find(({ field, text }) => {
      if (field === "pr") return text === values.repo + "#" + pr.number;
      return field === undefined
        ? fields.some((name) => values[name].includes(text))
        : values[field].includes(text);
    })?.label;
  }
  return { count: rules.length, match };
}
