import catalog from './scanner-catalog.json' with { type: 'json' };
import { languageCodes } from './languages.js';
import { passesMatchThreshold } from './scanner-match.js';

const crops = {
  apple: ['Apple','सेब','ਸੇਬ','સફરજન','सफरचंद','ఆపిల్','ஆப்பிள்'],
  blueberry: ['Blueberry','ब्लूबेरी','ਬਲੂਬੇਰੀ','બ્લૂબેરી','ब्लूबेरी','బ్లూబెర్రీ','புளூபெர்ரி'],
  cherry: ['Cherry','चेरी','ਚੈਰੀ','ચેરી','चेरी','చెర్రీ','செர்ரி'],
  maize: ['Maize','मक्का','ਮੱਕੀ','મકાઈ','मका','మొక్కజొన్న','மக்காச்சோளம்'],
  grape: ['Grapes','अंगूर','ਅੰਗੂਰ','દ્રાક્ષ','द्राक्षे','ద్రాక్ష','திராட்சை'],
  orange: ['Orange','संतरा','ਸੰਤਰਾ','નારંગી','संत्रे','నారింజ','ஆரஞ்சு'],
  peach: ['Peach','आड़ू','ਆੜੂ','પીચ','पीच','పీచ్','பீச்'],
  pepper: ['Bell pepper','शिमला मिर्च','ਸ਼ਿਮਲਾ ਮਿਰਚ','શિમલા મરચું','ढोबळी मिरची','క్యాప్సికం','குடைமிளகாய்'],
  potato: ['Potato','आलू','ਆਲੂ','બટાકા','बटाटा','బంగాళాదుంప','உருளைக்கிழங்கு'],
  raspberry: ['Raspberry','रास्पबेरी','ਰਾਸਪਬੇਰੀ','રાસબેરી','रास्पबेरी','రాస్ప్‌బెర్రీ','ராஸ்பெர்ரி'],
  soybean: ['Soybean','सोयाबीन','ਸੋਇਆਬੀਨ','સોયાબીન','सोयाबीन','సోయాబీన్','சோயாபீன்'],
  squash: ['Squash','स्क्वैश','ਸਕਵੈਸ਼','સ્ક્વોશ','स्क्वॅश','స్క్వాష్','ஸ்குவாஷ்'],
  strawberry: ['Strawberry','स्ट्रॉबेरी','ਸਟ੍ਰਾਬੇਰੀ','સ્ટ્રોબેરી','स्ट्रॉबेरी','స్ట్రాబెర్రీ','ஸ்ட்ராபெர்ரி'],
  tomato: ['Tomato','टमाटर','ਟਮਾਟਰ','ટામેટાં','टोमॅटो','టమాటా','தக்காளி']
};

const hints = {
  scab: ['Apple scab','सेब की पपड़ी','ਸੇਬ ਦੀ ਖੁਰੰਡ','સફરજનનો સ્કેબ','सफरचंदावरील खपली','ఆపిల్ స్కాబ్','ஆப்பிள் ஸ்கேப்'],
  blackRot: ['Black rot','काली सड़न','ਕਾਲੀ ਸੜਨ','કાળો સડો','काळी कुज','నల్ల కుళ్లు','கருப்பு அழுகல்'],
  cedarRust: ['Cedar apple rust','सेब का रतुआ','ਸੇਬ ਦੀ ਕੁੰਗੀ','સફરજનનો ગેરુ','सफरचंदावरील तांबेरा','ఆపిల్ తుప్పు తెగులు','ஆப்பிள் துரு நோய்'],
  healthy: ['Resembles a healthy leaf','स्वस्थ पत्ती जैसी दिखती है','ਸਿਹਤਮੰਦ ਪੱਤੇ ਵਰਗੀ','તંદુરસ્ત પાન જેવું','निरोगी पानासारखे दिसते','ఆరోగ్యకరమైన ఆకులా ఉంది','ஆரோக்கியமான இலை போல் தெரிகிறது'],
  powderyMildew: ['Powdery mildew','चूर्णिल फफूंदी','ਚਿੱਟਾ ਚੂਰਨ ਰੋਗ','ભૂકી છારો','भुरी','బూడిద తెగులు','சாம்பல் நோய்'],
  grayLeafSpot: ['Gray leaf spot','धूसर पत्ती धब्बा','ਸਲੇਟੀ ਪੱਤਾ ਧੱਬਾ','ભૂખરા પાનના ડાઘ','राखाडी पान ठिपके','బూడిద ఆకు మచ్చలు','சாம்பல் இலைப்புள்ளி'],
  commonRust: ['Common rust','सामान्य रतुआ','ਆਮ ਕੁੰਗੀ','સામાન્ય ગેરુ','सामान्य तांबेरा','సాధారణ తుప్పు తెగులు','பொதுத் துரு நோய்'],
  northernBlight: ['Northern leaf blight','उत्तरी पत्ती झुलसा','ਉੱਤਰੀ ਪੱਤਾ ਝੁਲਸ ਰੋਗ','ઉત્તરી પાનનો ઝાળ','उत्तरी पान करपा','ఉత్తర ఆకు ఎండు తెగులు','வடக்கு இலைக்கருகல்'],
  esca: ['Esca','एस्का','ਐਸਕਾ','એસ્કા','एस्का','ఎస్కా','எஸ்கா'],
  isariopsis: ['Isariopsis leaf spot','इसारियोप्सिस पत्ती धब्बा','ਇਸਾਰੀਓਪਸਿਸ ਪੱਤਾ ਧੱਬਾ','ઇસારિયોપ્સિસ પાનના ડાઘ','इसारिओप्सिस पान ठिपके','ఇసారియాప్సిస్ ఆకు మచ్చలు','இசாரியாப்சிஸ் இலைப்புள்ளி'],
  citrusGreening: ['Citrus greening','संतरे का हरित रोग','ਸੰਤਰੇ ਦਾ ਹਰਿਆਪਣ ਰੋਗ','નારંગીનો ગ્રીનિંગ રોગ','संत्र्याचा ग्रीनिंग रोग','సిట్రస్ గ్రీనింగ్','சிட்ரஸ் பசுமை நோய்'],
  bacterialSpot: ['Bacterial spot','जीवाणु धब्बा','ਜੀਵਾਣੂ ਧੱਬਾ','જીવાણુ ડાઘ','जिवाणू ठिपके','బ్యాక్టీరియా మచ్చలు','பாக்டீரியா புள்ளி'],
  earlyBlight: ['Early blight','अगेती झुलसा','ਅਗੇਤਾ ਝੁਲਸ ਰੋਗ','વહેલો ઝાળ','लवकर येणारा करपा','తొలి ఆకు ఎండు తెగులు','முன் இலைக்கருகல்'],
  lateBlight: ['Late blight','पछेती झुलसा','ਪਿਛੇਤਾ ਝੁਲਸ ਰੋਗ','મોડો ઝાળ','उशिरा येणारा करपा','చివరి ఆకు ఎండు తెగులు','பின் இலைக்கருகல்'],
  leafScorch: ['Leaf scorch','पत्ती झुलसन','ਪੱਤੇ ਦਾ ਝੁਲਸਣਾ','પાન દાઝવું','पाने करपणे','ఆకు మాడటం','இலை வெந்தல்']
};

export const scanClasses = catalog;
export const scanCrops = Object.keys(crops);
export const supportsQuickCrop = crop => Object.hasOwn(crops, crop);
export const scanCrop = id => Number.isInteger(id) ? catalog[id]?.[0] : undefined;
export const healthyScan = id => catalog[id]?.[1] === 'healthy';
const translate = (values, language) => values?.[languageCodes.indexOf(language)] ?? values?.[0];
export const scanCropName = (crop, language) => translate(crops[crop], language);
export const scanHint = (id, language) => translate(hints[catalog[id]?.[1]], language);

export function matchesCrop(match, crop) {
  return Boolean(match && !match.unstable && scanCrop(match.id) === crop && passesMatchThreshold(match));
}
