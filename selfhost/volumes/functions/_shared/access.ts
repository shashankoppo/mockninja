export function isMissingRpc(error: { message?: string; code?: string } | null) {
  const message = error?.message || '';
  return error?.code === 'PGRST202' || /could not find the function|schema cache/i.test(message);
}

type GateClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
};

type MfaClient = {
  auth: {
    mfa: {
      getAuthenticatorAssuranceLevel: () => PromiseLike<{
        data: { currentLevel?: string | null; nextLevel?: string | null } | null;
        error: { message?: string } | null;
      }>;
    };
  };
};

export async function resolveStudentGate(
  client: GateClient,
  userId: string,
): Promise<{ error?: string; message?: string | null }> {
  const { data, error } = await client.rpc('student_product_gate', { p_user: userId });
  if (!error) return { message: typeof data === 'string' && data ? data : null };
  return { error: 'Could not confirm account access. Try again.' };
}

export async function requireAal2(userClient: MfaClient): Promise<string | null> {
  const { data, error } = await userClient.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return 'Could not confirm two-factor status. Try again.';
  if (data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') {
    return 'Complete two-factor authentication before using this feature.';
  }
  return null;
}
