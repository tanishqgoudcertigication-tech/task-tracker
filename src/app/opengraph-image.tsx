import { ImageResponse } from 'next/og';

export const alt = 'Task Tracker';
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px',
          backgroundColor: '#0F1215',
          color: '#E6EAF0',
          fontFamily: 'sans-serif',
          borderTop: '8px solid #FF3B30',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div
            style={{
              width: '52px',
              height: '52px',
              borderRadius: '26px',
              backgroundColor: '#171A1F',
              border: '2px solid #2A3038',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '22px',
              fontWeight: 700,
            }}
          >
            <span style={{ color: '#FF3B30' }}>T</span>
            <span>T</span>
          </div>
          <span
            style={{
              fontSize: '24px',
              fontWeight: 600,
              letterSpacing: '-0.01em',
            }}
          >
            Task Tracker
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div
            style={{
              fontSize: '18px',
              letterSpacing: '0.2em',
              color: '#FF5A4F',
              fontWeight: 600,
            }}
          >
            DAILY TEAM ACCOUNTABILITY
          </div>
          <div
            style={{
              fontSize: '58px',
              fontWeight: 600,
              lineHeight: 1.1,
              color: '#FFFFFF',
            }}
          >
            Show up every day. Verify work with photo proof.
          </div>
          <div
            style={{
              fontSize: '24px',
              color: '#9AA3AE',
              lineHeight: 1.4,
            }}
          >
            Assign tasks to anyone, track live completion progress, and keep your 365-day streak going.
          </div>
        </div>

        <div style={{ display: 'flex', gap: '16px' }}>
          {['Task Assignment', 'Photo Proof', 'Live Progress', '365-Day Calendar'].map(
            (badge) => (
              <div
                key={badge}
                style={{
                  padding: '10px 20px',
                  borderRadius: '999px',
                  backgroundColor: '#171A1F',
                  border: '1px solid #2A3038',
                  fontSize: '18px',
                  color: '#D9DEE5',
                }}
              >
                {badge}
              </div>
            )
          )}
        </div>
      </div>
    ),
    { ...size }
  );
}
