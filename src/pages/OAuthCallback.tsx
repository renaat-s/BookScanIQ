import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { Loader2, CheckCircle2, XCircle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { functionMessage } from '@/lib/function-error';
import { isExpectedOAuthState } from '@/lib/oauth-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

type Status = 'processing' | 'success' | 'error';

interface Props {
  provider: 'xero' | 'quickbooks';
}

const titleMap = {
  xero: 'Xero',
  quickbooks: 'QuickBooks',
};

const OAuthCallback = ({ provider }: Props) => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>('processing');
  const [message, setMessage] = useState('Finishing connection…');
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const exchange = async () => {
      const code = searchParams.get('code');
      const error = searchParams.get('error');
      const realmId = searchParams.get('realmId'); // QuickBooks only

      const expected = isExpectedOAuthState(provider, searchParams.get('state'));

      if (error) {
        setStatus('error');
        setMessage(`${titleMap[provider]} wasn't connected. You can try again from Settings.`);
        return;
      }
      if (!expected) {
        setStatus('error');
        setMessage('This connection was not started from this browser tab. Please start it again from Settings.');
        return;
      }
      if (!code) {
        setStatus('error');
        setMessage('Missing authorization code in callback URL.');
        return;
      }
      if (provider === 'quickbooks' && !realmId) {
        setStatus('error');
        setMessage('Missing realmId in QuickBooks callback URL.');
        return;
      }

      const redirectUri = `${window.location.origin}/oauth/${provider}`;
      const fnName =
        provider === 'xero' ? 'xero-oauth-callback' : 'quickbooks-oauth-callback';

      const payload: Record<string, string> = { code, redirect_uri: redirectUri };
      if (provider === 'quickbooks' && realmId) payload.realm_id = realmId;

      const { data, error: invokeErr } = await supabase.functions.invoke(fnName, {
        body: payload,
      });

      if (invokeErr || (data && data.error)) {
        console.error('OAuth callback error:', invokeErr || data?.error);
        setStatus('error');
        setMessage(await functionMessage(invokeErr, data?.error ?? 'Failed to complete connection.'));
        return;
      }

      setStatus('success');
      setMessage(`${titleMap[provider]} connected successfully.`);
      // Auto-redirect back to settings with confirmation flag
      setTimeout(() => navigate(`/settings?connected=${provider}`), 1500);
    };

    exchange();
  }, [provider, searchParams, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-6">
      <Helmet>
        <title>Connecting {titleMap[provider]} – BookScanIQ</title>
      </Helmet>
      <Card className="w-full max-w-md shadow-card">
        <CardContent className="space-y-4 p-8">
          {status === 'processing' && (
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          )}
          {status === 'success' && (
            <CheckCircle2 className="h-8 w-8 text-success" />
          )}
          {status === 'error' && (
            <XCircle className="h-8 w-8 text-destructive" />
          )}
          <h1 className="text-xl font-semibold">
            {status === 'processing' && `Connecting ${titleMap[provider]}…`}
            {status === 'success' && `${titleMap[provider]} connected`}
            {status === 'error' && 'Connection failed'}
          </h1>
          <p className="text-muted-foreground">{message}</p>
          {status !== 'processing' && (
            <Button onClick={() => navigate('/settings')} variant="hero">
              Back to settings
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default OAuthCallback;
