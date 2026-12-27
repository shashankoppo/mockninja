// Mistake Re-attempt Edge Function: build a private mock from the student's wrong or unanswered questions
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

type AttemptRow = { id: string; status: string; user_id: string; mock_test_id: string };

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

    const body = req.method === 'POST' ? await req.json().catch(() => ({})) as { attempt_id?: string; mode?: string } : {};
    const attemptId = typeof body.attempt_id === 'string' ? body.attempt_id : '';
    const mode = body.mode === 'unanswered' ? 'unanswered' : 'wrong';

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

    let scopedAttempt: AttemptRow | null = null;
    if (attemptId) {
      const { data: attempt, error: attemptError } = await serviceClient
        .from('attempts')
        .select('id, status, user_id, mock_test_id')
        .eq('id', attemptId)
        .maybeSingle();
      if (attemptError) {
        return new Response(JSON.stringify({ error: attemptError.message }), {
          status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (!attempt || attempt.user_id !== user.id || attempt.status !== 'SUBMITTED') {
        return new Response(JSON.stringify({ error: 'That submitted attempt was not found.' }), {
          status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      scopedAttempt = attempt as AttemptRow;
    }

    let selectedIds: string[] = [];

    if (mode === 'unanswered') {
      let attemptsQuery = serviceClient
        .from('attempts')
        .select('id, mock_test_id')
        .eq('user_id', user.id)
        .eq('status', 'SUBMITTED');
      if (scopedAttempt) attemptsQuery = attemptsQuery.eq('id', scopedAttempt.id);

      const { data: attempts, error: attemptsError } = await attemptsQuery;
      if (attemptsError) {
        return new Response(JSON.stringify({ error: attemptsError.message }), {
          status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (!attempts || attempts.length === 0) {
        return new Response(JSON.stringify({ error: 'No unanswered questions to practise yet.' }), {
          status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const mockIds = [...new Set(attempts.map((row: { mock_test_id: string }) => row.mock_test_id))];
      const attemptIds = attempts.map((row: { id: string }) => row.id);

      const [{ data: links, error: linkError }, { data: responses, error: respError }] = await Promise.all([
        serviceClient.from('mock_test_questions').select('mock_test_id, question_id').in('mock_test_id', mockIds),
        serviceClient.from('responses').select('attempt_id, question_id, answer').in('attempt_id', attemptIds),
      ]);
      if (linkError || respError) {
        return new Response(JSON.stringify({ error: (linkError || respError)?.message || 'Could not load unanswered questions.' }), {
          status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const answered = new Set(
        (responses || [])
          .filter((row: { answer: unknown }) => row.answer !== null && row.answer !== undefined)
          .map((row: { attempt_id: string; question_id: string }) => `${row.attempt_id}:${row.question_id}`),
      );
      const unanswered = new Set<string>();
      for (const attempt of attempts as { id: string; mock_test_id: string }[]) {
        for (const link of (links || []) as { mock_test_id: string; question_id: string }[]) {
          if (link.mock_test_id !== attempt.mock_test_id) continue;
          if (!answered.has(`${attempt.id}:${link.question_id}`)) unanswered.add(link.question_id);
        }
      }
      selectedIds = [...unanswered];
    } else {
      let respQuery = serviceClient
        .from('responses')
        .select(`
          question_id,
          attempt:attempt_id ( id, status, user_id, mock_test_id )
        `)
        .eq('is_correct', false)
        .eq('attempt.user_id', user.id)
        .eq('attempt.status', 'SUBMITTED');
      if (scopedAttempt) respQuery = respQuery.eq('attempt_id', scopedAttempt.id);

      const { data: wrongResponses, error: respError } = await respQuery;
      if (respError) {
        return new Response(JSON.stringify({ error: respError.message }), {
          status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      selectedIds = [...new Set(
        (wrongResponses || []).map((r: { question_id: string }) => r.question_id),
      )];
    }

    if (selectedIds.length === 0) {
      return new Response(JSON.stringify({
        error: mode === 'unanswered' ? 'No unanswered questions to practise yet.' : 'No wrong answers to re-attempt yet.',
      }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const shuffled = [...selectedIds].sort(() => Math.random() - 0.5);
    selectedIds = shuffled.slice(0, 30);

    const { data: refMock } = await serviceClient
      .from('mock_tests')
      .select('marking_scheme')
      .eq('status', 'PUBLISHED')
      .limit(1)
      .maybeSingle();

    const markingScheme = refMock?.marking_scheme || {
      mcq: { correct: 4, wrong: -1 },
      numerical: { correct: 4, wrong: 0 },
    };

    const title = mode === 'unanswered' ? 'Unanswered Practice' : 'Mistake Re-attempt';
    const { data: newMock, error: mockError } = await serviceClient
      .from('mock_tests')
      .insert({
        title,
        category: title,
        mode: 'PRACTICE',
        duration_min: Math.min(180, selectedIds.length * 3),
        total_marks: selectedIds.length * 4,
        access: 'FREE',
        status: 'PUBLISHED',
        kind: 'MISTAKE_REATTEMPT',
        owner_user_id: user.id,
        visibility: 'PRIVATE',
        marking_scheme: markingScheme,
        meta_json: { question_count: selectedIds.length, source_attempt_id: scopedAttempt?.id ?? null, mode },
      })
      .select('id')
      .single();

    if (mockError) {
      return new Response(JSON.stringify({ error: mockError.message }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const mtqRows = selectedIds.map((questionId, i) => ({
      mock_test_id: newMock.id,
      question_id: questionId,
      position: i + 1,
      section: 'A',
    }));

    const { error: linkError } = await serviceClient
      .from('mock_test_questions')
      .insert(mtqRows);

    if (linkError) {
      return new Response(JSON.stringify({ error: linkError.message }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({
      mock_test_id: newMock.id,
      question_count: selectedIds.length,
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
