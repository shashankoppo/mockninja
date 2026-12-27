// Daily Target Mock Edge Function: generate or fetch today's daily mock for the student
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

function isMissingRpc(error: { message?: string; code?: string } | null) {
  const message = error?.message || '';
  return error?.code === 'PGRST202' || /could not find the function|schema cache/i.test(message);
}

async function resolveStudentGate(
  client: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>; from: (table: string) => any },
  userId: string,
): Promise<{ error?: string; message?: string | null }> {
  const { data, error } = await client.rpc('student_product_gate', { p_user: userId });
  if (!error) return { message: typeof data === 'string' && data ? data : null };
  if (!isMissingRpc(error)) return { error: 'Could not confirm account access. Try again.' };
  const preferred = await client.from('profiles').select('role, status, birth_year, guardian_consent_at').eq('id', userId).maybeSingle();
  const profile = preferred.error
    ? (await client.from('profiles').select('role, birth_year, guardian_consent_at').eq('id', userId).maybeSingle()).data
    : preferred.data;
  if (!profile) return { error: 'Your profile could not be found.' };
  if (profile.role === 'ADMIN') return { message: null };
  if (profile.status === 'SUSPENDED') return { message: 'Your account is suspended.' };
  if (profile.birth_year == null) return { message: 'Finish onboarding before using this feature.' };
  const year = new Date().getFullYear();
  if (profile.birth_year > year || profile.birth_year < year - 90) return { message: 'Enter a valid birth year before using this feature.' };
  if (year - profile.birth_year < 18 && !profile.guardian_consent_at) {
    return { message: 'A parent or guardian must approve this account first.' };
  }
  return { message: null };
}

function istDateKey(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
}

async function fallbackDailyMock(
  serviceClient: ReturnType<typeof createClient>,
  userId: string,
  forDate: string,
  count: number,
  difficulty: string,
): Promise<string | null> {
  const { data: existing } = await serviceClient
    .from('user_daily_mocks')
    .select('mock_test_id')
    .eq('user_id', userId)
    .eq('for_date', forDate)
    .maybeSingle();
  if (existing?.mock_test_id) return existing.mock_test_id as string;

  let query = serviceClient
    .from('questions')
    .select('id')
    .eq('review_status', 'PUBLISHED')
    .limit(Math.max(count * 4, 40));
  if (difficulty !== 'ANY') query = query.eq('difficulty', difficulty);
  const { data: questions, error: questionError } = await query;
  if (questionError || !questions?.length) return null;

  const picked = [...questions].sort(() => Math.random() - 0.5).slice(0, count);
  const { data: mock, error: mockError } = await serviceClient
    .from('mock_tests')
    .insert({
      title: `Daily Target Mock — ${forDate}`,
      category: 'daily target',
      mode: 'EXAM',
      duration_min: Math.max(picked.length * 2, 1),
      total_marks: picked.length * 4,
      access: 'FREE',
      status: 'PUBLISHED',
      kind: 'DAILY_TARGET',
      owner_user_id: userId,
      visibility: 'PRIVATE',
      meta_json: { requested: count, delivered: picked.length, for_date: forDate, difficulty, source: 'fallback' },
    })
    .select('id')
    .single();
  if (mockError || !mock?.id) return null;

  const { error: linkError } = await serviceClient.from('mock_test_questions').insert(
    picked.map((question, index) => ({
      mock_test_id: mock.id,
      question_id: question.id,
      position: index,
      section: 'Daily Target',
    })),
  );
  if (linkError) {
    await serviceClient.from('mock_tests').delete().eq('id', mock.id);
    return null;
  }

  const { error: dailyError } = await serviceClient.from('user_daily_mocks').insert({
    user_id: userId,
    mock_test_id: mock.id,
    for_date: forDate,
  });
  if (dailyError) {
    const { data: raced } = await serviceClient
      .from('user_daily_mocks')
      .select('mock_test_id')
      .eq('user_id', userId)
      .eq('for_date', forDate)
      .maybeSingle();
    return (raced?.mock_test_id as string | undefined) ?? null;
  }
  return mock.id as string;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey);
    const gate = await resolveStudentGate(serviceClient, user.id);
    if (gate.error) {
      return new Response(JSON.stringify({ error: gate.error }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (gate.message) {
      return new Response(JSON.stringify({ error: gate.message }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: profile } = await serviceClient
      .from('profiles')
      .select('daily_mock_size')
      .eq('id', user.id)
      .maybeSingle();

    const mockSize = profile?.daily_mock_size ?? 15;

    let difficulty = 'ANY';
    try {
      const body = await req.json();
      if (body && typeof body.difficulty === 'string') difficulty = body.difficulty;
    } catch {
      difficulty = 'ANY';
    }
    if (!['ANY', 'EASY', 'MEDIUM', 'HARD'].includes(difficulty)) {
      return new Response(JSON.stringify({ error: 'Invalid difficulty' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const forDate = istDateKey();

    const { data: existing } = await serviceClient
      .from('user_daily_mocks')
      .select('mock_test_id')
      .eq('user_id', user.id)
      .eq('for_date', forDate)
      .maybeSingle();

    if (existing) {
      return new Response(JSON.stringify({
        mock_test_id: existing.mock_test_id,
        for_date: forDate,
        already_exists: true,
      }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const { data: mockTestId, error: buildError } = await serviceClient.rpc('build_daily_target_mock', {
      p_user: user.id,
      p_count: mockSize,
      p_for_date: forDate,
      p_difficulty: difficulty,
    });

    let resolvedId = typeof mockTestId === 'string' ? mockTestId : null;
    if (!resolvedId) {
      resolvedId = await fallbackDailyMock(serviceClient, user.id, forDate, mockSize, difficulty);
    }

    if (!resolvedId) {
      return new Response(JSON.stringify({
        error: buildError?.message || 'Today\'s set could not be built because no published practice questions are available yet.',
        mock_test_id: null,
        for_date: forDate,
      }), {
        status: buildError ? 500 : 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({
      mock_test_id: resolvedId,
      for_date: forDate,
      already_exists: false,
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
