const CONSENT_COPY = {
  en: {
    title: "Allow other signed-in Inclura members to find my profile",
    description: "If enabled, your name, profile photo, location, category and bio may appear in member search, messaging and community discovery. You can turn this off at any time in Edit Profile.",
  },
  fr: {
    title: "Autoriser les autres membres connectés d’Inclura à trouver mon profil",
    description: "Si cette option est activée, votre nom, votre photo de profil, votre localisation, votre catégorie et votre biographie peuvent apparaître dans la recherche de membres, la messagerie et la découverte communautaire. Vous pouvez la désactiver à tout moment dans Modifier le profil.",
  },
  es: {
    title: "Permitir que otros miembros conectados de Inclura encuentren mi perfil",
    description: "Si activas esta opción, tu nombre, foto de perfil, ubicación, categoría y biografía podrán aparecer en la búsqueda de miembros, la mensajería y el descubrimiento de la comunidad. Puedes desactivarla cuando quieras en Editar perfil.",
  },
  pt: {
    title: "Permitir que outros membros com sessão iniciada na Inclura encontrem o meu perfil",
    description: "Se estiver ativada, o seu nome, fotografia de perfil, localização, categoria e biografia poderão aparecer na pesquisa de membros, nas mensagens e na descoberta da comunidade. Pode desativá-la a qualquer momento em Editar perfil.",
  },
  ar: {
    title: "السماح لأعضاء إنكلورا المسجلين الآخرين بالعثور على ملفي الشخصي",
    description: "عند التفعيل، قد يظهر اسمك وصورة ملفك الشخصي وموقعك وفئتك ونبذتك التعريفية في البحث عن الأعضاء والرسائل واكتشاف المجتمع. يمكنك إيقاف هذا الخيار في أي وقت من صفحة تعديل الملف الشخصي.",
  },
  sw: {
    title: "Ruhusu wanachama wengine walioingia kwenye Inclura kupata wasifu wangu",
    description: "Ukiwasha chaguo hili, jina lako, picha ya wasifu, eneo, aina na wasifu mfupi vinaweza kuonekana kwenye utafutaji wa wanachama, ujumbe na ugunduzi wa jumuiya. Unaweza kulizima wakati wowote kwenye Hariri Wasifu.",
  },
  ha: {
    title: "Ba wa sauran membobin Inclura da suka shiga su nemo bayanin martabata",
    description: "Idan an kunna wannan zaɓin, sunanka, hoton bayanin martaba, wurinka, rukuni da taƙaitaccen bayani na iya bayyana a binciken membobi, saƙonni da gano al'umma. Za ka iya kashe shi a kowane lokaci a Gyara Bayanin Martaba.",
  },
  yo: {
    title: "Gba àwọn ọmọ ẹgbẹ́ Inclura tó ti wọlé láyè láti rí profaili mi",
    description: "Tí o bá tan aṣàyàn yìí, orúkọ rẹ, fọ́tò profaili, ibi tí o wà, ẹ̀ka àti àlàyé nípa rẹ lè hàn nínú ìwá ọmọ ẹgbẹ́, ìfiránṣẹ́ àti ìṣàwárí àwùjọ. O lè pa á nígbàkigbà nínú Ṣàtúnṣe Profaili.",
  },
  ig: {
    title: "Kwe ka ndị otu Inclura ndị banyere na akaụntụ ha chọta profaịlụ m",
    description: "Ọ bụrụ na ị gbanye nhọrọ a, aha gị, foto profaịlụ, ebe ị nọ, ngalaba na nkọwa gbasara gị nwere ike ịpụta na ọchụchọ ndị otu, ozi na nchọpụta obodo. Ị nwere ike gbanyụọ ya oge ọ bụla na Dezie Profaịlụ.",
  },
  zh: {
    title: "允许其他已登录的 Inclura 会员找到我的个人资料",
    description: "启用后，您的姓名、头像、位置、类别和个人简介可能会显示在会员搜索、消息和社区发现中。您可以随时在“编辑个人资料”中关闭此选项。",
  },
  pcm: {
    title: "Allow oda Inclura members wey don sign in to find my profile",
    description: "If you enable am, your name, profile photo, location, category and bio fit show for member search, messaging and community discovery. You fit turn am off anytime for Edit Profile.",
  },
  am: {
    title: "ሌሎች የገቡ የ Inclura አባላት የእኔን መገለጫ እንዲያገኙ ፍቀድ",
    description: "ይህ ባህሪ ከተገበረ፣ የእርስዎ ስም፣ የመገለጫ ፎቶ፣ አካባቢ፣ ምድብ እና ባዮ በአባል ፍለጋ፣ በመልእክት መላላኪያ እና በማህበረሰብ ግኝት ውስጥ ሊታዩ ይችላሉ። ይህንን በማንኛውም ጊዜ በ መገለጫ አርትዕ ውስጥ ማሰናከል ይችላሉ።",
  },
  zu: {
    title: "Vumela amanye amalungu e-Inclura angene ngemvume ukuba athole iphrofayela yami",
    description: "Uma inikwe amandla, igama lakho, isithombe sephrofayela, indawo, isigaba kanye ne-bio kungavela ekusesheni kwamalungu, imiyalezo kanye nokutholwa komphakathi. Ungakuvala lokhu nganoma yisiphi isikhathi ku-Hlela iphrofayela.",
  },
};

export function getMemberDirectoryConsentCopy(languageCode) {
  const normalized = String(languageCode || "en").trim().toLowerCase().split("-")[0];
  return CONSENT_COPY[normalized] || CONSENT_COPY.en;
}
