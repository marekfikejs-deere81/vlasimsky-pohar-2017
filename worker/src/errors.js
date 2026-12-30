/** Chyba s českou hláškou pro uživatele, bez vnitřních detailů. */
export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
