/** An error whose message is safe and useful to show to the person waiting. */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}

export const NOT_FOUND = "Repository not found. If it is private, sign in and install the ChangeLens GitHub App on it.";
