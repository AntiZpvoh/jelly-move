import { forwardRef } from 'react';

const GLYPHS = {
  pencil: '<path d="M11.4 2.6 13.4 4.6 5.8 12.2 3.2 13l.6-2.6 7.6-7.8Z"/>',
  person: '<circle cx="8" cy="4.6" r="2"/><path d="M4.2 13.2c.5-2.3 1.9-3.4 3.8-3.4s3.3 1.1 3.8 3.4"/>',
  camera: '<path d="M6.2 4.2 7.1 3h1.8l.9 1.2"/><rect x="2.2" y="4.2" width="11.6" height="8.2" rx="1.4"/><circle cx="8" cy="8.3" r="2"/>',
  note: '<path d="M9.2 3.2v6.6"/><circle cx="7.2" cy="11.2" r="1.8"/><path d="M9.2 3.2 12.6 4.3"/>',
  play: '<path d="M6 3.6v8.8L12.6 8 6 3.6Z"/>',
  record: '<circle cx="8" cy="8" r="4.2"/>',
  redo: '<path d="M13.4 8.4a5.4 5.4 0 1 1-5.4-5.6"/><path d="M6.2 1.2 8.8 2.8 6.2 4.4"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
  'arrow-left': '<path d="M10.2 3.4 5 8l5.2 4.6M5 8h8"/>',
  'arrow-right': '<path d="M5.8 3.4 11 8l-5.2 4.6M3 8h8"/>',
  check: '<path d="M3.2 8.3 6.4 11.4 12.8 4.4"/>',
  trash: '<path d="M3.4 4.6h9.2M6.2 4.6V3.4h3.6v1.2M5.2 4.6l.5 8h4.6l.5-8"/>',
  stop: '<rect x="4.4" y="4.4" width="7.2" height="7.2" rx="1"/>',
  pause: '<path d="M5 3.4v9.2M11 3.4v9.2"/>',
  speaker: '<path d="M3.2 6.2h2.1L8.6 3.6v8.8L5.3 9.8H3.2z"/><path d="M10.6 6.1a2.8 2.8 0 0 1 0 3.8"/>',
  'speaker-off': '<path d="M3.2 6.2h2.1L8.6 3.6v8.8L5.3 9.8H3.2z"/><path d="M11 6.2 13.8 9.4M13.8 6.2 11 9.4"/>',
  download: '<path d="M8 2.6v6.6M5.4 6.8 8 9.4l2.6-2.6M3.2 12.8h9.6"/>',
  upload: '<path d="M8 10.2V3.6M5.4 6 8 3.4 10.6 6M3.2 12.8h9.6"/>',
  heart: '<path d="M8 13.1 3.5 8.7a2.5 2.5 0 0 1 3.6-3.5L8 6.2l.9-1a2.5 2.5 0 0 1 3.6 3.5L8 13.1Z"/>',
  search: '<circle cx="7" cy="7" r="4.2"/><path d="m10.4 10.4 2.8 2.8"/>',
  share: '<circle cx="4" cy="8" r="1.6"/><circle cx="12" cy="4.2" r="1.6"/><circle cx="12" cy="11.8" r="1.6"/><path d="m5.4 7.2 5-2.4M5.5 8.8l5 2.2"/>',
  x: '<path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8"/>',
  compass: '<circle cx="8" cy="8" r="5.7"/><path d="M8 3.1 9.15 6.85 12.9 8 9.15 9.15 8 12.9 6.85 9.15 3.1 8 6.85 6.85Z"/>',
  library: '<rect x="2.3" y="6.1" width="2.2" height="6.5" rx="0.5"/><rect x="5.4" y="3.1" width="2.2" height="9.5" rx="0.5"/><rect x="8.5" y="4.4" width="2.2" height="8.2" rx="0.5"/><rect x="11.6" y="6.7" width="2.1" height="5.9" rx="0.5"/>',
};

export function Icon({ name }) {
  return (
    <svg
      className="btn-icon"
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-glyph={name}
      dangerouslySetInnerHTML={{ __html: GLYPHS[name] ?? '' }}
    />
  );
}

export const IconButton = forwardRef(function IconButton({ icon, children, className = '', ...props }, ref) {
  return (
    <button ref={ref} type="button" className={className} {...props}>
      {icon ? <Icon name={icon} /> : null}
      <span className="btn-label">{children}</span>
    </button>
  );
});
