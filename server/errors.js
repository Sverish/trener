// @ts-check
'use strict';

class HttpError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} code
   * @param {string} message
   * @param {unknown} [details]
   */
  constructor(statusCode, code, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function apiError(statusCode, code, message, details) {
  return new HttpError(statusCode, code, message, details);
}

module.exports = { HttpError, apiError };
