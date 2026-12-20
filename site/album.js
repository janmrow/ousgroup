const buildTrack = (number, title, duration, mixMaster, bonus = false) => {
  const stem = String(number).padStart(2, '0');
  return {
    number,
    title,
    duration,
    mixMaster,
    bonus,
    sources: {
      opus: `audio/${stem}.ogg`,
      flac: `audio/${stem}.flac`,
      mp3: `audio/${stem}.mp3`,
    },
  };
};

export const album = {
  artist: 'Tech',
  title: '19:22',
  year: 2026,
  tracks: [
    buildTrack(1, 'Parabola Lotu', 112.419342, 'Michos'),
    buildTrack(2, '3Bit', 311.761678, 'Tech'),
    buildTrack(3, 'Szpony', 210.833356, 'Michos'),
    buildTrack(4, 'Tora! Tora!', 279.753537, 'Michos'),
    buildTrack(5, 'Ale Szczerze...', 177.272744, 'Michos'),
    buildTrack(6, 'Pozytywka', 160.370385, 'Michos'),
    buildTrack(7, 'Mój Taniec', 268.146077, 'Michos'),
    buildTrack(8, 'X-Razy', 261.581610, 'Michos'),
    buildTrack(9, 'Środki Masowego Peklażu', 220.106009, 'Michos'),
    buildTrack(10, 'Hypnotic-Tattoo', 214.475102, 'Hugiz', true),
  ],
};
