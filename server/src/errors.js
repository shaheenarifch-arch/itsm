/** Error that maps directly to an HTTP response. */
export class HttpError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code stable machine-readable code
   * @param {string} message human-readable message
   * @param {unknown} [details]
   */
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Users must never see the name of the engine behind the API. */
export const scrub = (text) => String(text ?? '').replace(/\bi-?top\b/gi, 'the service desk');

export const UNAVAILABLE = 'Service temporarily unavailable';
