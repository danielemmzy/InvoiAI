from app.core.supabase import create_supabase_client


def test_supabase_clients_disable_http2():
    """Guard the HTTP/2 GOAWAY fix.

    Supabase's SDK defaults to HTTP/2, whose long-lived connections are
    periodically terminated by the edge. The PostgREST client retries 503/520
    responses but not transport failures, so that surfaced as intermittent
    UPSTREAM_UNAVAILABLE 503s. Clients must stay on HTTP/1.1.
    """

    client = create_supabase_client(
        "https://test.supabase.co",
        "test-key",
    )
    session = client.postgrest.session

    assert session._transport._pool._http2 is False
    assert session.follow_redirects is True
    assert session.timeout.connect == 10.0
    assert session.timeout.read == 120.0
