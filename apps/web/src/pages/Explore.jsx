import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAccount } from '../cloud/account.jsx';
import { createDraftApi } from '../cloud/client.js';
import { cloudConfig } from '../cloud/drafts.js';
import { coverSrc } from '../../../../src/activity.js';
import { Icon } from '../components/Icon.jsx';
import { Screen } from '../components/Screen.jsx';
import { PATH } from '../paths.js';

const FILTERS = [
  ['all', 'All activities'],
  ['saved', 'Saved'],
  ['upper-limb', 'Upper limb'],
  ['lower-limb', 'Lower limb'],
  ['seated', 'Seated'],
  ['standing', 'Standing'],
];

const TAG_LABELS = {
  'upper-limb': 'Upper limb',
  'lower-limb': 'Lower limb',
  seated: 'Seated',
  standing: 'Standing',
  'soft-synth': 'Soft synth',
};

function tagLine(tags) {
  const labels = (Array.isArray(tags) ? tags : [])
    .map((tag) => TAG_LABELS[tag])
    .filter((label) => label && label !== 'Soft synth');
  return labels.join(' · ');
}

export function Explore() {
  const account = useAccount();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const filter = params.get('tag') ?? 'all';
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('');
  const [marked, setMarked] = useState(() => new Set());
  const cloud = cloudConfig(import.meta.env);
  const configured = cloud.ok;
  const picture = (value) => coverSrc(value, configured ? cloud.url : '');
  const api = useMemo(() => createDraftApi(), []);

  useEffect(() => {
    if (!configured || filter === 'saved') return undefined;
    let ignore = false;
    setStatus('Loading activities.');
    api.listPublic(query.trim(), filter).then((listed) => {
      if (ignore) return;
      setRows(listed ?? []);
      setStatus('');
    }).catch((error) => {
      if (ignore) return;
      setRows([]);
      const text = error instanceof Error ? error.message : '';
      setStatus(/function|schema cache/i.test(text)
        ? 'Sharing is not ready on this project yet. Apply the latest database migration, then reload.'
        : 'Activities could not be loaded.');
    });
    return () => {
      ignore = true;
    };
  }, [api, configured, filter, query]);

  useEffect(() => {
    if (!configured || filter !== 'saved') return undefined;
    if (!account.user) {
      setRows([]);
      setStatus('Sign in to see saved activities.');
      return undefined;
    }
    let ignore = false;
    setStatus('Loading activities.');
    api.listBookmarks().then((listed) => {
      if (ignore) return;
      const cards = listed ?? [];
      setRows(cards);
      setMarked(new Set(cards.map((row) => row.activity_id)));
      setStatus('');
    }).catch((error) => {
      if (ignore) return;
      setRows([]);
      const text = error instanceof Error ? error.message : '';
      setStatus(/function|schema cache/i.test(text)
        ? 'Saving is not ready on this project yet. Apply the latest database migration, then reload.'
        : 'Saved activities could not be loaded.');
    });
    return () => {
      ignore = true;
    };
  }, [account.user?.id, api, configured, filter]);

  useEffect(() => {
    const userId = account.user?.id;
    if (!userId || !configured || filter === 'saved') {
      if (!userId || !configured) setMarked(new Set());
      return undefined;
    }
    let ignore = false;
    api.listBookmarkIds().then((listed) => {
      if (!ignore) setMarked(new Set((listed ?? []).map((row) => row.activity_id)));
    }).catch(() => {
      if (!ignore) setMarked(new Set());
    });
    return () => {
      ignore = true;
    };
  }, [account.user?.id, api, configured, filter]);

  function setQuery(value) {
    const next = new URLSearchParams(params);
    if (value) next.set('q', value);
    else next.delete('q');
    setParams(next, { replace: true });
  }

  function setFilter(value) {
    const next = new URLSearchParams(params);
    if (value && value !== 'all') next.set('tag', value);
    else next.delete('tag');
    setParams(next, { replace: true });
  }

  async function toggle(id) {
    if (!account.user) return;
    const saved = !marked.has(id);
    const removed = rows.find((row) => row.activity_id === id);
    setMarked((current) => {
      const next = new Set(current);
      if (saved) next.add(id);
      else next.delete(id);
      return next;
    });
    if (filter === 'saved' && !saved) {
      setRows((current) => current.filter((row) => row.activity_id !== id));
    }
    try {
      await api.setBookmark(id, saved);
    } catch {
      setMarked((current) => {
        const next = new Set(current);
        if (saved) next.delete(id);
        else next.add(id);
        return next;
      });
      if (filter === 'saved' && !saved && removed) {
        setRows((current) => [removed, ...current.filter((row) => row.activity_id !== id)]);
      }
    }
  }

  const needle = query.trim().toLowerCase();
  const visible = filter === 'saved'
    ? rows.filter((row) => !needle || `${row.title} ${row.description ?? ''} ${row.author_display ?? ''}`.toLowerCase().includes(needle))
    : rows;

  return (
    <Screen
      title="Discover activities"
      lede="Activities people have shared. The trained poses can be played on this device without teaching them again."
    >
      <label className="search-field">
        <Icon name="search" />
        <span className="visually-hidden">Search activities</span>
        <input
          type="search"
          placeholder="Search activities, movements..."
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="chip-row" role="toolbar" aria-label="Activity filters">
        {FILTERS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className="chip"
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {status ? <p className="hint explore-empty">{status}</p> : null}
      {!status && visible.length === 0 ? (
        <p className="hint explore-empty">
          {filter === 'saved'
            ? (needle ? 'Nothing matches that search.' : 'Nothing is saved yet.')
            : 'Nothing is shared yet.'}
        </p>
      ) : null}
      {visible.length > 0 ? (
        <ul className="discover-grid">
          {visible.map((row) => (
            <li className="discover-card" key={row.activity_id}>
              <Link className="cover-link" to={{ pathname: PATH.activity(row.activity_id), search: location.search }}>
                {picture(row.cover) ? (
                  <div className="cover cover-photo">
                    <img src={picture(row.cover)} alt="" />
                  </div>
                ) : (
                  <div className="cover cover-mint" aria-hidden="true">
                    <span className="library-mark"><Icon name="note" /></span>
                  </div>
                )}
                <div className="discover-copy">
                  <h2>{row.title}</h2>
                  <p className="discover-meta">{row.author_display}</p>
                  <p>{row.description || tagLine(row.tags) || 'A shared activity.'}</p>
                </div>
              </Link>
              <div className="discover-foot">
                <span>{tagLine(row.tags) || 'Shared'}</span>
                {account.user ? (
                  <button
                    type="button"
                    className="heart"
                    aria-pressed={marked.has(row.activity_id)}
                    aria-label={marked.has(row.activity_id) ? `Remove ${row.title}` : `Save ${row.title}`}
                    onClick={() => toggle(row.activity_id)}
                  >
                    <Icon name="heart" />
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </Screen>
  );
}
