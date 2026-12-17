/** Plays a story's YouTube video inside the app (YouTube's own player, privacy-enhanced address). */
import React from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';

export const ytThumb = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

export function VideoPlayer({ id, width }: { id: string; width: number }) {
  const height = Math.round((width * 9) / 16);
  const src = `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0&modestbranding=1`;
  if (Platform.OS === 'web')
    return (
      <View style={{ width, height, backgroundColor: '#000' }}>
        {React.createElement('iframe', { src, style: { width: '100%', height: '100%', border: 0 }, allow: 'encrypted-media; picture-in-picture; fullscreen', allowFullScreen: true })}
      </View>
    );
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#000;height:100%}iframe{border:0;width:100%;height:100%}</style></head>
<body><iframe src="${src}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></body></html>`;
  return (
    <View style={{ width, height, backgroundColor: '#000' }}>
      <WebView source={{ html, baseUrl: 'https://www.mavynews.com' }} allowsFullscreenVideo allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false} javaScriptEnabled style={{ backgroundColor: '#000' }} />
    </View>
  );
}
