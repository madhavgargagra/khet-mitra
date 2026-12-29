const umn = 'https://extension.umn.edu/agriculture/specialty-crops/vegetable-farming/disease-management/';
const leafSpots = 'https://extension.umn.edu/garden-and-home/yard-and-garden/yard-and-garden-problems/tomato-leaf-spot-diseases';
const florida = 'https://ask.ifas.ufl.edu/publication/';

function entry(source, en, hi) {
  const fields = ([name, symptoms, action, prevention]) => ({ name, symptoms, action, prevention });
  return { source, en: fields(en), hi: fields(hi) };
}

// Class IDs match the pinned ONNX model's id2label configuration.
export const conditions = {
  28: entry(florida + 'pp353', [
    'Bacterial spot', 'Small dark marks appear on leaves. Fruit can develop raised, scabby spots.',
    'Check fruit and nearby plants for spots. Avoid handling wet plants.',
    'Start with clean seeds or transplants, water at soil level, and rotate out of tomatoes and peppers.'
  ], [
    'जीवाणु धब्बा', 'पत्तियों पर छोटे गहरे धब्बे और फलों पर उभरे, खुरदरे निशान दिख सकते हैं।',
    'फलों और पास के पौधों पर धब्बे देखें। गीले पौधों को छूने से बचें।',
    'स्वस्थ बीज या पौध लें, सिंचाई जड़ों के पास करें और अगली बार टमाटर या मिर्च की जगह दूसरी फसल लगाएँ।'
  ]),
  29: entry(umn + 'early-blight-in-tomato-and-potato', [
    'Early blight', 'Older leaves often develop brown spots with rings and yellowing around them.',
    'Remove a few affected lower leaves while plants are dry. Clean tools before using them on healthy plants.',
    'Water at the base, mulch bare soil, and space plants to improve airflow.'
  ], [
    'अगेती झुलसा', 'पुरानी पत्तियों पर गोल छल्लों जैसे भूरे धब्बे और उनके आसपास पीलापन दिख सकता है।',
    'पौधे सूखे हों तो नीचे की कुछ प्रभावित पत्तियाँ हटाएँ। स्वस्थ पौधे पर इस्तेमाल से पहले औज़ार साफ़ करें।',
    'जड़ों के पास पानी दें, मिट्टी को पलवार से ढकें और पौधों के बीच हवा के लिए जगह रखें।'
  ]),
  30: entry(umn + 'late-blight', [
    'Late blight', 'Irregular, wet-looking patches can turn brown quickly. White growth may appear in humid weather.',
    'Limit contact with affected plants and ask a local crop advisor to confirm promptly, especially if symptoms are spreading.',
    'Inspect transplants before planting, manage volunteer tomatoes and potatoes, and avoid wetting the foliage.'
  ], [
    'पछेती झुलसा', 'पानी से भीगे जैसे अनियमित धब्बे तेज़ी से भूरे पड़ सकते हैं। नमी में सफ़ेद परत दिख सकती है।',
    'प्रभावित पौधों को कम छुएँ और जल्दी किसी स्थानीय कृषि विशेषज्ञ से पुष्टि कराएँ, खासकर अगर लक्षण फैल रहे हों।',
    'रोपाई से पहले पौध देखें, अपने आप उगे टमाटर और आलू के पौधे हटाएँ और पत्तियाँ गीली करने से बचें।'
  ]),
  31: entry(umn + 'tomato-leaf-mold', [
    'Leaf mold', 'Look for pale yellow patches above and a velvety olive coating below, especially in humid tunnels.',
    'Increase ventilation and check the underside of older leaves for signs of mold.',
    'Use drip irrigation, space plants, and clean greenhouse supports and equipment between crops.'
  ], [
    'पत्ती की फफूंद', 'ऊपर हल्के पीले धब्बे और नीचे जैतूनी रंग की मखमली परत दिख सकती है, खासकर नम पॉलीहाउस में।',
    'हवा का आवागमन बढ़ाएँ और पुरानी पत्तियों की निचली सतह पर फफूंद देखें।',
    'टपक सिंचाई करें, पौधों के बीच दूरी रखें और अगली फसल से पहले सहारे व उपकरण साफ़ करें।'
  ]),
  32: entry(leafSpots, [
    'Septoria leaf spot', 'Lower leaves can develop small round spots with light centers and tiny dark specks.',
    'Remove a few badly spotted lower leaves and keep leaves dry when watering.',
    'Mulch the soil, stake plants, and leave enough room for air to circulate.'
  ], [
    'सेप्टोरिया पत्ती धब्बा', 'निचली पत्तियों पर छोटे गोल धब्बे दिख सकते हैं, जिनका बीच हल्का होता है और उसमें काले बिंदु होते हैं।',
    'नीचे की कुछ ज़्यादा प्रभावित पत्तियाँ हटाएँ और सिंचाई करते समय पत्तियाँ सूखी रखें।',
    'मिट्टी पर पलवार बिछाएँ, पौधों को सहारा दें और उनके बीच हवा के लिए जगह रखें।'
  ]),
  33: entry(florida + 'in169', [
    'Spider mites', 'Look for tiny pale dots, bronzing, or fine webbing. Mites often hide beneath the leaf.',
    'Inspect several leaf undersides with a magnifier and consult a local crop advisor if the affected area is growing.',
    'Scout regularly, especially in hot, dry periods, and protect beneficial insects and predatory mites.'
  ], [
    'मकड़ी माइट', 'पत्तियों पर बारीक हल्के बिंदु, कांस्य रंग या महीन जाला दिख सकता है। माइट अक्सर पत्ती के नीचे होते हैं।',
    'आवर्धक शीशे से कई पत्तियों की निचली सतह देखें। असर फैल रहा हो तो स्थानीय कृषि विशेषज्ञ से बात करें।',
    'गर्म और सूखे मौसम में नियमित जाँच करें और मित्र कीटों व माइट खाने वाले जीवों को बचाएँ।'
  ]),
  34: entry(florida + 'pp351', [
    'Target spot', 'Brown ringed spots can merge across a leaf. Similar symptoms occur with early blight.',
    'Check older leaves and fruit, and get a local diagnosis before choosing a treatment.',
    'Rotate with crops outside the tomato family and clear volunteer plants, weeds, and old crop debris.'
  ], [
    'टारगेट स्पॉट', 'छल्लेदार भूरे धब्बे आपस में जुड़ सकते हैं। अगेती झुलसे में भी ऐसे लक्षण होते हैं।',
    'पुरानी पत्तियाँ और फल देखें, और उपचार चुनने से पहले स्थानीय विशेषज्ञ से पुष्टि कराएँ।',
    'फसल चक्र में टमाटर परिवार से बाहर की फसल लगाएँ और खरपतवार, अपने आप उगे पौधे व पुराने अवशेष हटाएँ।'
  ]),
  35: entry(florida + 'in1430', [
    'Tomato yellow leaf curl virus', 'Young leaves can turn yellow and curl upward, and plants may stop growing normally.',
    'Check nearby plants for whiteflies and ask a local crop advisor how to contain a suspected infection.',
    'Choose resistant varieties and inspect new transplants for whiteflies or symptoms.'
  ], [
    'टमाटर पीली पत्ती मोड़क वायरस', 'नई पत्तियाँ पीली होकर ऊपर मुड़ सकती हैं और पौधे की बढ़वार रुक सकती है।',
    'पास के पौधों पर सफ़ेद मक्खी देखें और संक्रमण रोकने के लिए स्थानीय कृषि विशेषज्ञ से सलाह लें।',
    'प्रतिरोधी किस्में चुनें और नई पौध में सफ़ेद मक्खी या लक्षण देखें।'
  ]),
  36: entry(umn + 'tomato-viruses', [
    'Tomato mosaic virus', 'Leaves may show light and dark green mottling, distortion, and slower growth.',
    'Avoid handling healthy plants after a suspect plant. Ask a local crop advisor to confirm the cause.',
    'Buy clean seed or transplants, choose resistant varieties, and sanitize tools between plants.'
  ], [
    'टमाटर मोज़ेक वायरस', 'पत्तियों पर हल्के और गहरे हरे चकत्ते दिख सकते हैं। पत्तियाँ टेढ़ी हो सकती हैं और बढ़वार धीमी पड़ सकती है।',
    'संदिग्ध पौधे को छूने के बाद स्वस्थ पौधों को न छुएँ। कारण की पुष्टि स्थानीय कृषि विशेषज्ञ से कराएँ।',
    'रोगमुक्त बीज या पौध और प्रतिरोधी किस्में चुनें। एक पौधे से दूसरे पर जाने से पहले औज़ार साफ़ करें।'
  ]),
  37: entry('https://extension.umn.edu/vegetables/growing-tomatoes', [
    'Healthy-looking leaf', 'The photo most closely matches healthy tomato leaves in the model.',
    'Check other leaves and stems if you still see symptoms on the plant.',
    'Inspect new growth regularly and water the soil at the base.'
  ], [
    'स्वस्थ दिखने वाली पत्ती', 'यह तस्वीर मॉडल की स्वस्थ टमाटर पत्तियों से सबसे अधिक मिलती है।',
    'पौधे पर लक्षण दिखें तो दूसरी पत्तियों और तनों की भी जाँच करें।',
    'नई बढ़वार की नियमित जाँच करें और जड़ों के पास मिट्टी में पानी दें।'
  ])
};
