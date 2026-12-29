import { localize } from './languages.js';

export const topics = {
  plants: [
    { en:['Feel the soil before watering. If it’s still wet, check again later.', 'Check more than one spot. The edge of the field can dry faster than the middle.'],
      hi:['सिंचाई से पहले मिट्टी छूकर देखें। अगर मिट्टी गीली है, तो बाद में फिर जाँचें।', 'एक से ज़्यादा जगह की मिट्टी देखें। खेत के किनारे की मिट्टी बीच से जल्दी सूख सकती है।'] },
    { en:['Write down when you watered or noticed a change in the crop.', 'When you notice something unusual, write where in the field you saw it. That makes it easier to check again.'],
      hi:['सिंचाई की तारीख या फसल में दिखा बदलाव डायरी में लिखें।', 'कुछ अलग दिखे तो लिखें कि खेत में किस जगह दिखा। अगली बार वहाँ फिर देखना आसान होगा।'] }
  ],
  scan: [
    { en:['Take the photo in daylight. If the leaf shines, try bright shade.', 'Keep your shadow off the leaf so its colour and spots show clearly.'],
      hi:['दिन की रोशनी में फ़ोटो लें। पत्ती पर चमक दिखे तो हल्की छाँव में फ़ोटो लें।', 'अपनी परछाईं पत्ती पर न पड़ने दें, ताकि उसका रंग और धब्बे साफ़ दिखें।'] },
    { en:['Move closer so the problem is easy to see.', 'If the photo looks blurry, hold the phone with both hands and tap the area on your screen to focus.'],
      hi:['पास जाकर तस्वीर लें, ताकि समस्या साफ़ दिखे।', 'फ़ोटो धुँधली हो तो फ़ोन दोनों हाथों से पकड़ें और स्क्रीन पर समस्या वाली जगह छूकर फ़ोकस करें।'] }
  ]
};

export function mountFarmTips(panel) {
  const topic = topics[panel.dataset.farmTips];
  const heading = panel.querySelector('h3');
  const cards = [...panel.querySelectorAll('.farm-tip-card')];
  let language = 'en';

  function renderToggle(button, extra) {
    button.setAttribute('aria-expanded', String(!extra.hidden));
    const key = extra.hidden ? 'more' : 'close';
    button.querySelector('.helper-more').textContent = localize('tipLabels', key, language, tipLabels[key][language === 'hi' ? 1 : 0]);
  }

  const helpers = cards.map(card => {
    const button = card.querySelector('button');
    const extra = card.querySelector('.farm-tip-extra');
    const message = card.querySelector('.farm-tip-message');
    message.id = button.getAttribute('aria-controls') + '-main';
    button.setAttribute('aria-describedby', message.id);
    button.addEventListener('click', () => {
      extra.hidden = !extra.hidden;
      renderToggle(button, extra);
    });
    return { button, extra, message };
  });

  return locale => {
    language = locale;
    heading.textContent = localize('tipLabels', 'heading', language, tipLabels.heading[language === 'hi' ? 1 : 0]);
    for (const [index, { button, extra, message }] of helpers.entries()) {
      [message.textContent, extra.textContent] = localize('tips', panel.dataset.farmTips + index, language, topic[index][language] ?? topic[index].en);
      renderToggle(button, extra);
    }
  };
}

export const tipLabels = {
  more:['Another tip','एक और सुझाव'],
  close:['Close extra tip','सुझाव बंद करें'],
  heading:['Tips from Khet Mitra','खेत मित्र के सुझाव']
};
