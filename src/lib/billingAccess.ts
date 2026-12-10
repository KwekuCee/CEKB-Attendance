// This only decides whether to request billing; the server still authorizes it.
export function shouldRequestBilling(
  signedIn: boolean,
  user: { id?: string; role?: string; church?: string } | null,
  token: string | null,
): boolean {
  return Boolean(
    signedIn && token && user?.id && user.church?.trim() &&
    (user.role === 'Church Admin' || user.role === 'Church Pastor'),
  );
}

export function isAccessDenied(status: number): boolean {
  return status === 401 || status === 403;
}