export function stripJsonExtensions(input: string): string {
  const withoutBom = input.startsWith("\uFEFF") ? input.slice(1) : input;
  // Match comments together so URLs stay inside blocks; whitespace keeps adjacent tokens apart.
  let stripped = withoutBom.replace(
    /("(?:[^"\\]|\\.)*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (match, stringLiteral: string | undefined) => (stringLiteral ? match : " "),
  );

  // A comma right after an opener trails nothing, so leave it for JSON.parse to reject.
  stripped = stripped.replace(
    /("(?:[^"\\]|\\.)*")|([[{]\s*,)|,(\s*[}\]])/g,
    (
      match,
      stringLiteral: string | undefined,
      leadingComma: string | undefined,
      bracket: string | undefined,
    ) => (stringLiteral || leadingComma ? match : (bracket ?? "")),
  );

  return stripped;
}
