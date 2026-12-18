/** A refusal with a message for the person using the admin panel. */
export class AdminRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminRefused";
  }
}
