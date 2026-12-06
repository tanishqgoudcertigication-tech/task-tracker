import { ImageResponse } from 'next/og';

export const size = {
  width: 32,
  height: 32,
};

export const contentType = 'image/png';

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#171A1F',
          borderRadius: '8px',
          border: '2px solid #2A3038',
          fontSize: 15,
          fontWeight: 700,
          color: '#E6EAF0',
          fontFamily: 'sans-serif',
        }}
      >
        <span style={{ color: '#FF3B30' }}>T</span>
        <span>T</span>
      </div>
    ),
    { ...size }
  );
}
