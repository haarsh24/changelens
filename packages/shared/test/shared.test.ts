import { describe, expect, it } from "vitest";
import { isSafeRef, isSafeSubfolder, parseGitHubUrl } from "../src/github-url";
import { redactLines, redactSecrets } from "../src/redact";

describe("GitHub links", () => {
  it("accepts repositories, branches and pull requests", () => {
    expect(parseGitHubUrl("https://github.com/pallets/flask")).toEqual({ owner: "pallets", repo: "flask" });
    expect(parseGitHubUrl("github.com/pallets/flask.git")).toEqual({ owner: "pallets", repo: "flask" });
    expect(parseGitHubUrl("pallets/flask")).toEqual({ owner: "pallets", repo: "flask" });
    expect(parseGitHubUrl("https://github.com/a/b/pull/12/files")).toEqual({ owner: "a", repo: "b", pr: 12 });
    expect(parseGitHubUrl("https://github.com/a/b/tree/feature/x")).toEqual({ owner: "a", repo: "b", ref: "feature/x" });
  });

  it.each([
    "",
    "https://gitlab.com/a/b",
    "https://github.com.evil.test/a/b",
    "https://evil.test/github.com/a/b",
    "file:///etc/passwd",
    "git@github.com:a/b.git",
    "https://user@github.com/a/b",
    "https://github.com/a",
    "https://github.com/a/..",
    "https://github.com/a/b/tree/--upload-pack=x",
    "https://github.com/a b/c",
    "../../etc",
    "http://169.254.169.254/latest",
  ])("rejects %j", (input) => {
    expect(() => parseGitHubUrl(input)).toThrow("Enter a GitHub link");
  });

  it("rejects refs and folders that could be read as options or climb out", () => {
    expect(isSafeRef("-x")).toBe(false);
    expect(isSafeRef("a..b")).toBe(false);
    expect(isSafeSubfolder("../x")).toBe(false);
    expect(isSafeSubfolder("/x")).toBe(false);
    expect(isSafeSubfolder("packages/web")).toBe(true);
  });
});

describe("secret redaction", () => {
  it("hides keys, tokens, passwords and connection strings", () => {
    expect(redactSecrets("const k = 'AKIA" + "ABCDEFGHIJKLMNOP';")).toBe("const k = '[redacted]';");
    expect(redactSecrets('password: "hunter2hunter2"')).toBe('password: "[redacted]"');
    expect(redactSecrets("postgres://app:s3cretpw@db/x")).toBe("postgres://app:[redacted]@db/x");
    expect(redactSecrets("const token = process.env.TOKEN;")).toBe("const token = process.env.TOKEN;");
  });

  it("hides every line of a private key block", () => {
    const lines = ["key = '''", "-----BEGIN RSA " + "PRIVATE KEY-----", "MIIEpAIBAAKCAQEA", "-----END RSA " + "PRIVATE KEY-----", "'''"];
    expect(redactLines(lines)).toEqual(["key = '''", "[redacted]", "[redacted]", "[redacted]", "'''"]);
  });
});
