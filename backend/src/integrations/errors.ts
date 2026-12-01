/** A refusal the integration routes answer with its own status and code,
 *  instead of reading the status out of the message text. */
export class IntegrationServiceError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 503,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "IntegrationServiceError";
  }
}
