import { useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";
import { useAccessibility } from "../context/AccessibilityProvider";
import AccessibilitySettings from "../components/AccessibilitySettings";
import DashboardLayout from "../components/DashboardLayout";
import { useAuth } from "../context/AuthContext";

// Each resource entry:
// name, description, whatItDoes, whoItHelps, type, platform, cost, offline, href, verified, instructions, availability
const RESOURCE_GROUPS = [
  {
    id: "deaf-hard-of-hearing",
    title: "Deaf and hard-of-hearing accessibility",
    summary: "Tools that turn sound into text, captions, alerts and visual signals.",
    items: [
      { name: "Google Live Transcribe", description: "Shows spoken words as text on an Android device in real time.", whatItDoes: "Converts speech to on-screen text.", whoItHelps: "People who are deaf or hard of hearing.", type: "Downloadable app", platform: "Android", cost: "Free", offline: "Requires internet for some languages", href: "https://play.google.com/store/apps/details?id=com.google.audio.hearing.visualization.accessibility.scribe", verified: true, instructions: "Install from Google Play, open the app, allow microphone access, then tap the microphone button." },
      { name: "Android Live Caption", description: "Adds captions to media playing on the device and some calls.", whatItDoes: "Generates captions for audio and video.", whoItHelps: "People who are deaf or hard of hearing.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline for some content", href: "https://support.google.com/accessibility/android/answer/9350862", verified: true, instructions: "Settings > Accessibility > Live Caption, then turn it on." },
      { name: "Sound Notifications", description: "Alerts you to important sounds such as doorbells, alarms and crying.", whatItDoes: "Detects sounds and sends visual or vibration alerts.", whoItHelps: "People who are deaf or hard of hearing.", type: "Downloadable app", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/9319142", verified: true, instructions: "Install Sound Notifications from Google Play, then enable the sounds you want to detect." },
      { name: "Apple Live Captions", description: "Generates captions for audio on iPhone, iPad and Mac.", whatItDoes: "Real-time captions for media and conversations.", whoItHelps: "People who are deaf or hard of hearing.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", cost: "Free", offline: "Works offline on supported devices", href: "https://support.apple.com/guide/iphone/get-live-captions-of-spoken-audio-iphe0990f7bb/ios", verified: true, instructions: "Settings > Accessibility > Live Captions, then turn it on." },
      { name: "Microsoft Teams live captions", description: "Captions for meetings in Microsoft Teams.", whatItDoes: "Live captions during video meetings.", whoItHelps: "People who are deaf or hard of hearing.", type: "External service", platform: "Web, Windows, Mac, mobile", cost: "Free with Teams", offline: "Requires internet", href: "https://support.microsoft.com/en-us/office/use-live-captions-in-microsoft-teams-meetings-4be2d304-f675-4b57-8347-c4a6a2b5e9e6", verified: true, instructions: "In a meeting, select More options > Turn on live captions." },
      { name: "Zoom captions", description: "Manual or automated captions in Zoom meetings.", whatItDoes: "Captions for video meetings.", whoItHelps: "People who are deaf or hard of hearing.", type: "External service", platform: "Web, Windows, Mac, mobile", cost: "Free with Zoom", offline: "Requires internet", href: "https://support.zoom.us/hc/en-us/articles/207279736", verified: true, instructions: "In a meeting, select CC or Live Transcript." },
      { name: "Google Meet captions", description: "Captions for Google Meet video calls.", whatItDoes: "Live captions during video calls.", whoItHelps: "People who are deaf or hard of hearing.", type: "External service", platform: "Web and mobile", cost: "Free with Meet", offline: "Requires internet", href: "https://support.google.com/meet/answer/9300309", verified: true, instructions: "In a meeting, select CC (captions) at the bottom." },
      { name: "Ava", description: "Real-time captioning app for conversations and meetings.", whatItDoes: "Live transcription for group conversations.", whoItHelps: "People who are deaf or hard of hearing.", type: "External service", platform: "Web, iOS, Android", cost: "Freemium", offline: "Requires internet", href: "https://www.ava.me/", verified: true, instructions: "Download from app store or use web version, create account, start a conversation." },
      { name: "Otter.ai", description: "Transcription and meeting notes with captions.", whatItDoes: "Speech-to-text transcription.", whoItHelps: "People who are deaf or hard of hearing.", type: "External service", platform: "Web, iOS, Android", cost: "Freemium", offline: "Requires internet", href: "https://otter.ai/", verified: true, instructions: "Create an account at otter.ai and start recording or import audio." },
    ],
  },
  {
    id: "blind-low-vision",
    title: "Blind and low-vision accessibility",
    summary: "Screen readers, magnification, object recognition and display adjustments.",
    items: [
      { name: "Google TalkBack", description: "Reads screen content aloud and helps navigate Android by touch.", whatItDoes: "Screen reader for Android.", whoItHelps: "People who are blind or have low vision.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/6283677", verified: true, instructions: "Settings > Accessibility > TalkBack, then turn it on." },
      { name: "Android Magnification", description: "Zooms part or all of the screen on Android.", whatItDoes: "Screen magnification.", whoItHelps: "People with low vision.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/6006949", verified: true, instructions: "Settings > Accessibility > Magnification, then turn it on." },
      { name: "Display size and text", description: "Controls text size, colour, contrast and dark display options on Android.", whatItDoes: "Display and text adjustments.", whoItHelps: "People with low vision.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/11183305", verified: true, instructions: "Settings > Display > Font size and Display size." },
      { name: "Apple VoiceOver", description: "Reads the iPhone, iPad and Mac screen and supports gesture navigation.", whatItDoes: "Screen reader for Apple devices.", whoItHelps: "People who are blind or have low vision.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/111779", verified: true, instructions: "Settings > Accessibility > VoiceOver, then turn it on." },
      { name: "Apple Zoom", description: "Magnifies the screen on iPhone, iPad and Mac.", whatItDoes: "Screen magnification.", whoItHelps: "People with low vision.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/guide/iphone/zoom-in-iph3e2e367e/ios", verified: true, instructions: "Settings > Accessibility > Zoom, then turn it on." },
      { name: "Windows Narrator", description: "Built-in screen reader for Windows.", whatItDoes: "Screen reader for Windows.", whoItHelps: "People who are blind or have low vision.", type: "Built-in device feature", platform: "Windows", cost: "Free", offline: "Works offline", href: "https://support.microsoft.com/en-us/windows/complete-guide-to-narrator-e4397a0d-ef4f-b386-d8ae-c172f109bdb1", verified: true, instructions: "Settings > Accessibility > Narrator, then turn it on. Shortcut: Windows + Ctrl + Enter." },
      { name: "Windows Magnifier", description: "Magnifies part or all of the screen on Windows.", whatItDoes: "Screen magnification.", whoItHelps: "People with low vision.", type: "Built-in device feature", platform: "Windows", cost: "Free", offline: "Works offline", href: "https://support.microsoft.com/en-us/windows/use-magnifier-to-make-things-on-the-screen-larger-2d59a20d-66e5-4546-8440-17699ec3d51d", verified: true, instructions: "Settings > Accessibility > Magnifier, then turn it on. Shortcut: Windows + Plus." },
      { name: "NVDA", description: "Free screen reader for Windows from NV Access.", whatItDoes: "Screen reader for Windows.", whoItHelps: "People who are blind or have low vision.", type: "Downloadable app", platform: "Windows", cost: "Free", offline: "Works offline", href: "https://www.nvaccess.org/download/", verified: true, instructions: "Download from nvaccess.org, run the installer, then launch NVDA." },
      { name: "JAWS", description: "Screen reader for Windows from Freedom Scientific.", whatItDoes: "Screen reader for Windows.", whoItHelps: "People who are blind or have low vision.", type: "Downloadable app", platform: "Windows", cost: "Paid", offline: "Works offline", href: "https://www.freedomscientific.com/products/software/jaws/", verified: true, instructions: "Download from Freedom Scientific website; a license is required for full use." },
      { name: "Seeing AI", description: "Describes people, text and objects around you using the camera.", whatItDoes: "Object and text recognition using AI.", whoItHelps: "People who are blind or have low vision.", type: "Downloadable app", platform: "iOS", cost: "Free", offline: "Some features work offline", href: "https://www.microsoft.com/en-us/ai/seeing-ai", verified: true, instructions: "Download from the App Store, allow camera access, then choose a channel." },
      { name: "Google Lookout", description: "Uses the camera to identify objects, text and currency.", whatItDoes: "Object and text recognition using AI.", whoItHelps: "People who are blind or have low vision.", type: "Downloadable app", platform: "Android", cost: "Free", offline: "Some features work offline", href: "https://play.google.com/store/apps/details?id=com.google.android.apps.accessibility.reveal", verified: true, instructions: "Install from Google Play, allow camera access, then choose a mode." },
      { name: "Be My Eyes", description: "Connects you with sighted volunteers or AI for visual assistance.", whatItDoes: "Visual assistance via volunteers or AI.", whoItHelps: "People who are blind or have low vision.", type: "Downloadable app", platform: "iOS and Android", cost: "Free", offline: "Requires internet", href: "https://www.bemyeyes.com/", verified: true, instructions: "Download from app store, create account, tap 'Call a volunteer' or 'Be My AI'." },
      { name: "Braille display support", description: "Guidance for using a Braille display with TalkBack or VoiceOver.", whatItDoes: "Braille output for screen readers.", whoItHelps: "People who are blind and use Braille.", type: "External guidance", platform: "Android and Apple devices", cost: "Hardware required", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/9032010", verified: true, instructions: "Pair the Braille display via Bluetooth, then enable it in accessibility settings." },
      { name: "Orca screen reader", description: "Free screen reader for Linux.", whatItDoes: "Screen reader for Linux.", whoItHelps: "People who are blind or have low vision.", type: "Downloadable app", platform: "Linux", cost: "Free", offline: "Works offline", href: "https://help.gnome.org/orca/introduction.html", verified: true, instructions: "Install via your Linux distribution package manager, then enable in settings." },
      { name: "ChromeVox", description: "Screen reader for ChromeOS.", whatItDoes: "Screen reader for Chromebooks.", whoItHelps: "People who are blind or have low vision.", type: "Built-in device feature", platform: "ChromeOS", cost: "Free", offline: "Works offline", href: "https://support.google.com/chromebook/answer/7031755", verified: true, instructions: "Settings > Accessibility > ChromeVox, then turn it on." },
      { name: "Colour filters and contrast", description: "Adjust colour filters and contrast for better visibility.", whatItDoes: "Colour and contrast adjustments.", whoItHelps: "People with low vision or colour blindness.", type: "Built-in device feature", platform: "Android, iOS, Windows, Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT207025", verified: true, instructions: "Open device accessibility settings and look for Colour Filters or Display Accommodations." },
    ],
  },
  {
    id: "mobility-physical",
    title: "Mobility and physical disabilities",
    summary: "Voice control, switch access, on-screen controls and alternative input devices.",
    items: [
      { name: "Google Voice Access", description: "Controls an Android device with voice commands.", whatItDoes: "Voice control for Android.", whoItHelps: "People with limited hand or arm movement.", type: "Downloadable app", platform: "Android", cost: "Free", offline: "Works offline after setup", href: "https://play.google.com/store/apps/details?id=com.google.android.apps.accessibility.voiceaccess", verified: true, instructions: "Install from Google Play, then enable in Settings > Accessibility > Voice Access." },
      { name: "Android Switch Access", description: "Lets you control Android with one or more switches.", whatItDoes: "Switch-based device control.", whoItHelps: "People with limited movement.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/6122836", verified: true, instructions: "Settings > Accessibility > Switch Access, then configure your switches." },
      { name: "Android Accessibility Menu", description: "Large on-screen menu for common actions such as screenshots and volume.", whatItDoes: "On-screen accessibility menu.", whoItHelps: "People with limited movement.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/9078941", verified: true, instructions: "Settings > Accessibility > Accessibility Menu, then turn it on." },
      { name: "Apple AssistiveTouch", description: "On-screen controls and custom gestures for iPhone and iPad.", whatItDoes: "On-screen controls and gestures.", whoItHelps: "People with limited hand or arm movement.", type: "Built-in device feature", platform: "iPhone and iPad", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT202658", verified: true, instructions: "Settings > Accessibility > Touch > AssistiveTouch, then turn it on." },
      { name: "Apple Voice Control", description: "Controls an Apple device by voice.", whatItDoes: "Voice control for Apple devices.", whoItHelps: "People with limited hand or arm movement.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/guide/iphone/voice-control-iph2c7a668/ios", verified: true, instructions: "Settings > Accessibility > Voice Control, then turn it on." },
      { name: "Apple Switch Control", description: "Control iPhone, iPad or Mac using one or more switches.", whatItDoes: "Switch-based device control.", whoItHelps: "People with limited movement.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT201370", verified: true, instructions: "Settings > Accessibility > Switch Control, then configure your switches." },
      { name: "Windows Speech Recognition", description: "Control Windows and dictate text by voice.", whatItDoes: "Voice control for Windows.", whoItHelps: "People with limited hand or arm movement.", type: "Built-in device feature", platform: "Windows", cost: "Free", offline: "Works offline", href: "https://support.microsoft.com/en-us/windows/use-voice-recognition-in-windows-83ff75bd-63eb-0b6c-18d4-6fae94050571", verified: true, instructions: "Settings > Accessibility > Speech, then turn on Windows Speech Recognition." },
      { name: "Windows Eye Control", description: "Control Windows using eye tracking.", whatItDoes: "Eye-tracking control for Windows.", whoItHelps: "People with very limited movement.", type: "Built-in device feature", platform: "Windows", cost: "Free (hardware required)", offline: "Works offline", href: "https://support.microsoft.com/en-us/windows/get-started-with-eye-control-in-windows-10-6309926a-4571-17eb-59d5-286c558f5125", verified: true, instructions: "Requires a supported eye tracker. Settings > Accessibility > Eye control." },
      { name: "Microsoft Adaptive Accessories", description: "Adaptive keyboards, mice and buttons from Microsoft.", whatItDoes: "Adaptive input hardware.", whoItHelps: "People with limited movement.", type: "External hardware", platform: "Windows", cost: "Paid", offline: "Works offline", href: "https://www.microsoft.com/en-us/accessibility/adaptive-accessories", verified: true, instructions: "Purchase from Microsoft or authorised retailers, then pair via Bluetooth or USB." },
      { name: "Android one-handed mode", description: "Shrinks the screen for easier one-handed use.", whatItDoes: "One-handed screen mode.", whoItHelps: "People with temporary or permanent hand limitations.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/pixelphone/answer/9082583", verified: true, instructions: "Settings > System > Gestures > One-handed mode." },
      { name: "Head tracking (iOS)", description: "Control iPhone or iPad using head movements.", whatItDoes: "Head-based pointer control.", whoItHelps: "People with limited hand movement.", type: "Built-in device feature", platform: "iPhone and iPad", cost: "Free", offline: "Works offline", href: "https://support.apple.com/guide/iphone/control-iphone-with-the-movement-of-your-head-iph9c3dc17cf/ios", verified: true, instructions: "Settings > Accessibility > Pointer Control > Head Tracking." },
    ],
  },
  {
    id: "speech-communication",
    title: "Speech and communication disabilities (AAC)",
    summary: "Augmentative and alternative communication tools and speech-generating devices.",
    items: [
      { name: "Android Select to Speak", description: "Reads selected text aloud on Android.", whatItDoes: "Text-to-speech for selected text.", whoItHelps: "People with reading or speech difficulties.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/9032496", verified: true, instructions: "Settings > Accessibility > Select to Speak, then turn it on." },
      { name: "Apple Speak Selection", description: "Reads selected text aloud on iPhone, iPad and Mac.", whatItDoes: "Text-to-speech for selected text.", whoItHelps: "People with reading or speech difficulties.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/guide/iphone/have-text-read-aloud-iph96b214f0/ios", verified: true, instructions: "Settings > Accessibility > Spoken Content > Speak Selection." },
      { name: "Google text-to-speech", description: "Built-in text-to-speech engine for Android.", whatItDoes: "Text-to-speech engine.", whoItHelps: "People with reading or speech difficulties.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/6006983", verified: true, instructions: "Settings > Accessibility > Text-to-speech output." },
      { name: "CoughDrop", description: "Cloud-based AAC app for communication.", whatItDoes: "Picture-based communication and speech generation.", whoItHelps: "People with speech or communication disabilities.", type: "External service", platform: "Web, iOS, Android", cost: "Freemium", offline: "Works offline with sync", href: "https://www.coughdrop.com/", verified: true, instructions: "Create an account at coughdrop.com, then download the app." },
      { name: "Proloquo2Go", description: "AAC app with symbol-based communication.", whatItDoes: "Picture-based communication and speech generation.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS", cost: "Paid", offline: "Works offline", href: "https://www.assistiveware.com/products/proloquo2go", verified: true, instructions: "Purchase from the App Store, then set up your vocabulary." },
      { name: "TouchChat", description: "AAC app for communication using symbols and text.", whatItDoes: "Picture-based and text-based communication.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS and Android", cost: "Paid", offline: "Works offline", href: "https://touchchatapp.com/", verified: true, instructions: "Purchase from app store, then configure your page sets." },
      { name: "LAMP Words for Life", description: "AAC app based on the LAMP approach.", whatItDoes: "Language-based communication.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS", cost: "Paid", offline: "Works offline", href: "https://lampwflapp.com/", verified: true, instructions: "Purchase from the App Store." },
      { name: "Grid 3", description: "AAC software for Windows with grid-based communication.", whatItDoes: "Grid-based communication and environmental control.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "Windows", cost: "Paid", offline: "Works offline", href: "https://thinksmartbox.com/product/grid-3/", verified: true, instructions: "Download from Smartbox website; a license is required." },
      { name: "Predictable", description: "Text-to-speech communication app.", whatItDoes: "Text-based speech generation.", whoItHelps: "People who can type but cannot speak.", type: "Downloadable app", platform: "iOS", cost: "Paid", offline: "Works offline", href: "https://therapy-box.co.uk/predictable", verified: true, instructions: "Purchase from the App Store." },
      { name: "Speech-generating devices", description: "Dedicated hardware for speech generation.", whatItDoes: "Hardware speech generation.", whoItHelps: "People with severe speech disabilities.", type: "External hardware", platform: "Cross-platform", cost: "Paid (often funded)", offline: "Works offline", href: "https://www.tobiidynavox.com/", verified: true, instructions: "Contact a specialist provider or speech therapist for assessment and funding." },
      { name: "Windows dictation", description: "Speech-to-text support in Windows.", whatItDoes: "Speech-to-text for Windows.", whoItHelps: "People who prefer speaking over typing.", type: "Built-in device feature", platform: "Windows", cost: "Free", offline: "Requires internet", href: "https://support.microsoft.com/en-us/windows/use-dictation-in-windows-4907343a-9530-4935-9231-8f00646c788c", verified: true, instructions: "Press Windows + H to start dictation." },
      { name: "Avaz AAC", description: "Picture- and text-based AAC app with vocabulary, prediction and speech output.", whatItDoes: "Picture- and text-based communication with speech output.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS and Android", cost: "Paid (free trial)", offline: "Varies", href: "https://avazapp.com/products/avaz-aac-app", verified: true, instructions: "Download from the App Store or Google Play, then set up your vocabulary.", availability: "Platforms verified: iOS, Android. Country and language availability not verified." },
      { name: "Jellow AAC", description: "Icon-based AAC communicator using pictures to build words, phrases and sentences.", whatItDoes: "Icon-based communication.", whoItHelps: "People with speech or communication disabilities, including early learners.", type: "Downloadable app", platform: "Android, iOS and Web", cost: "Free (Jellow Basic)", offline: "Varies", href: "https://jellow.org/", verified: true, instructions: "Download from Google Play or the App Store, or use the web version.", availability: "Platforms verified: Android, iOS, Web. Jellow Basic is free; Jellow Plus cost not verified. Country and language availability not verified." },
      { name: "LetMeTalk", description: "AAC app that lines up pictures into sentences read aloud.", whatItDoes: "Picture-based sentence building with speech output.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS (Android availability not verified)", cost: "Free", offline: "Varies", href: "https://apps.apple.com/us/app/letmetalk/id919990138", verified: true, instructions: "Download from the App Store.", availability: "iOS verified. Android availability not verified. Country and language availability not verified." },
      { name: "SymboTalk", description: "Create and use symbol-based communication boards that read aloud.", whatItDoes: "Symbol-based communication boards.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS, Android and Web", cost: "Free (paid sync option)", offline: "Varies", href: "https://www.symbotalk.com/", verified: true, instructions: "Use online or download from Google Play or the App Store.", availability: "Platforms verified: iOS, Android, Web. Online sync is a paid option. Country and language availability not verified." },
      { name: "TD Snap", description: "AAC software with symbol-supported and text-based page sets, with touch, eye gaze or switch access.", whatItDoes: "Symbol- and text-based AAC with multiple access methods.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS (iPad) and Windows", cost: "Free download (paid speech features)", offline: "Varies", href: "https://www.tobiidynavox.com/products/td-snap", verified: true, instructions: "Download from Tobii Dynavox; speech features require a subscription.", availability: "Platforms verified: iPad, Windows. Country and language availability not verified." },
      { name: "Proloquo4Text", description: "Text-to-speech AAC app for people who communicate by typing, with word and sentence prediction.", whatItDoes: "Text-based speech generation.", whoItHelps: "People who can type but cannot speak.", type: "Downloadable app", platform: "iOS (iPhone and iPad)", cost: "Paid", offline: "Varies", href: "https://www.assistiveware.com/products/proloquo4text", verified: true, instructions: "Purchase from the App Store.", availability: "Platform verified: iOS. Android, Windows and Web not verified. Country and language availability not verified." },
      { name: "GoTalk NOW", description: "Customisable AAC app for creating communication pages with core words and text-to-speech.", whatItDoes: "Customisable communication pages with speech output.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS (iPad)", cost: "Paid", offline: "Varies", href: "https://www.attainmentcompany.com/gotalk-now", verified: true, instructions: "Purchase from the App Store.", availability: "Platform verified: iPad. Country and language availability not verified." },
      { name: "Snap Core First", description: "Symbol-supported AAC page set based on core words, provided within TD Snap.", whatItDoes: "Symbol-based core-word communication.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS (iPad) and Windows (via TD Snap)", cost: "Varies (via TD Snap)", offline: "Varies", href: "https://www.tobiidynavox.com/pages/td-snap-core-first", verified: true, instructions: "Available as a page set within TD Snap.", availability: "Provided within TD Snap. Standalone cost not verified. Country and language availability not verified." },
      { name: "Boardmaker", description: "Creates, edits and shares symbol-based educational and communication materials.", whatItDoes: "Symbol-based communication and education materials.", whoItHelps: "People with speech or communication disabilities and educators.", type: "External service", platform: "Windows and Web", cost: "Paid (subscription or licence)", offline: "Varies", href: "https://www.tobiidynavox.com/pages/boardmaker-7", verified: true, instructions: "Subscribe or purchase from Tobii Dynavox.", availability: "Platforms verified: Windows, Web, Mac and Chromebook stated. Country and language availability not verified." },
      { name: "Lingraphica TalkPath Therapy", description: "Online practice for speech, language and cognitive skills, including for people with aphasia.", whatItDoes: "Speech, language and cognitive practice.", whoItHelps: "People with aphasia or speech difficulties.", type: "External service", platform: "Web and iOS", cost: "Free", offline: "Requires internet", href: "https://lingraphica.com/talkpath-therapy-aphasia-app/", verified: true, instructions: "Create a free account at lingraphica.com.", availability: "Platforms verified: Web, iOS. Android and Windows app availability not verified. Country and language availability not verified." },
      { name: "SoundingBoard", description: "Creates custom communication boards with symbols or photos and recorded messages.", whatItDoes: "Custom communication boards.", whoItHelps: "People with speech or communication disabilities.", type: "Downloadable app", platform: "iOS (iPhone, iPad, iPod touch)", cost: "Free (in-app purchases)", offline: "Varies", href: "https://www.ablenetinc.com/SoundingBoard", verified: true, instructions: "Download from the App Store.", availability: "Platform verified: iOS. Country and language availability not verified." },
    ],
  },
  {
    id: "dyslexia-reading",
    title: "Dyslexia and reading difficulties",
    summary: "Reading support, fonts, text-to-speech and focus tools.",
    items: [
      { name: "Microsoft Immersive Reader", description: "Reading support with line focus, syllables, pictures and read-aloud.", whatItDoes: "Reading and comprehension support.", whoItHelps: "People with dyslexia or reading difficulties.", type: "External service", platform: "Web and Windows", cost: "Free", offline: "Requires internet", href: "https://www.microsoft.com/en-us/education/products/immersive-reader", verified: true, instructions: "Available in Microsoft Edge (Immersive Reader icon) and supported apps." },
      { name: "Immersive Reader in Edge", description: "Read web pages with line focus and read-aloud in Microsoft Edge.", whatItDoes: "Web page reading support.", whoItHelps: "People with dyslexia or reading difficulties.", type: "Built-in device feature", platform: "Web (Edge)", cost: "Free", offline: "Requires internet", href: "https://support.microsoft.com/en-us/microsoft-edge/use-immersive-reader-in-microsoft-edge-7a6320d5-39ce-469c-9026-1ad522576447", verified: true, instructions: "Open a page in Edge, then select the Immersive Reader icon in the address bar." },
      { name: "OpenDyslexic font", description: "A free font designed for people with dyslexia.", whatItDoes: "Dyslexia-friendly font.", whoItHelps: "People with dyslexia.", type: "Downloadable app", platform: "Cross-platform", cost: "Free", offline: "Works offline", href: "https://opendyslexic.org/", verified: true, instructions: "Download from opendyslexic.org and install on your device or browser." },
      { name: "Bookshare", description: "Accessible books for people with reading barriers.", whatItDoes: "Accessible digital library.", whoItHelps: "People with dyslexia or visual impairments.", type: "External service", platform: "Web and mobile", cost: "Free for qualifying users", offline: "Works offline after download", href: "https://www.bookshare.org/", verified: true, instructions: "Register at bookshare.org; eligibility verification required." },
      { name: "Learning Ally", description: "Audiobooks and learning resources for people with reading difficulties.", whatItDoes: "Audiobook library.", whoItHelps: "People with dyslexia or visual impairments.", type: "External service", platform: "Web and mobile", cost: "Paid (membership)", offline: "Works offline after download", href: "https://learningally.org/", verified: true, instructions: "Register at learningally.org; membership required." },
      { name: "Kindle accessibility", description: "Text-to-speech and font options in Kindle.", whatItDoes: "Accessible reading on Kindle.", whoItHelps: "People with reading difficulties.", type: "External service", platform: "Web, iOS, Android", cost: "Free app (books vary)", offline: "Works offline after download", href: "https://www.amazon.com/gp/help/customer/display.html?nodeId=201036910", verified: true, instructions: "Download Kindle app, open a book, adjust font and enable text-to-speech." },
      { name: "Google Play Books", description: "Read-aloud and font options in Google Play Books.", whatItDoes: "Accessible reading with TTS.", whoItHelps: "People with reading difficulties.", type: "External service", platform: "Web, iOS, Android", cost: "Free app (books vary)", offline: "Works offline after download", href: "https://support.google.com/googleplay/answer/10671267", verified: true, instructions: "Open a book in Google Play Books, tap Read aloud." },
      { name: "BDA Dyslexia", description: "Dyslexia-friendly fonts and workplace guidance from the British Dyslexia Association.", whatItDoes: "Dyslexia guidance and resources.", whoItHelps: "People with dyslexia and employers.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.bdadyslexia.org.uk/advice/employers/creating-a-dyslexia-friendly-workplace/fonts-for-dyslexia", verified: true, instructions: "Visit the website for guidance on fonts and workplace adjustments." },
      { name: "Reading rulers and line focus", description: "Visual guides to help track lines of text.", whatItDoes: "Visual reading aids.", whoItHelps: "People with dyslexia or tracking difficulties.", type: "External guidance", platform: "Cross-platform", cost: "Free or paid", offline: "Works offline", href: "https://www.dyslexia-international.org/", verified: false, instructions: "Search for 'reading ruler' or 'line guide' tools; availability varies by region." },
    ],
  },
  {
    id: "cognitive-learning",
    title: "Cognitive, learning and neurodevelopmental needs",
    summary: "Focus, reading mode, simplified interfaces and scheduling support.",
    items: [
      { name: "Focus Assist (Windows)", description: "Reduces notifications to help you focus.", whatItDoes: "Notification management.", whoItHelps: "People with attention or cognitive difficulties.", type: "Built-in device feature", platform: "Windows", cost: "Free", offline: "Works offline", href: "https://support.microsoft.com/en-us/windows/turn-focus-assist-on-or-off-in-windows-10-5492f777-b110-c327-8a4c-350005ed83d3", verified: true, instructions: "Settings > System > Focus Assist." },
      { name: "Do Not Disturb (iOS/Android/Mac)", description: "Silences notifications for focus.", whatItDoes: "Notification silencing.", whoItHelps: "People with attention or cognitive difficulties.", type: "Built-in device feature", platform: "iOS, Android, Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT204321", verified: true, instructions: "Settings > Focus > Do Not Disturb." },
      { name: "Apple Guided Access", description: "Limits device to a single app.", whatItDoes: "Single-app mode for focus.", whoItHelps: "People with cognitive or attention difficulties.", type: "Built-in device feature", platform: "iPhone and iPad", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT202612", verified: true, instructions: "Settings > Accessibility > Guided Access, then turn it on." },
      { name: "Android screen pinning", description: "Pins a single app to the screen.", whatItDoes: "Single-app mode for focus.", whoItHelps: "People with cognitive or attention difficulties.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/android/answer/9455138", verified: true, instructions: "Settings > Security > Screen pinning." },
      { name: "Reading mode", description: "Simplifies web pages for easier reading.", whatItDoes: "Simplified web reading.", whoItHelps: "People with cognitive or reading difficulties.", type: "Built-in device feature", platform: "Android, Web", cost: "Free", offline: "Requires internet", href: "https://support.google.com/chrome/answer/14218344", verified: true, instructions: "In Chrome, tap the three dots > Reading mode." },
      { name: "Microsoft To Do", description: "Task and reminder management.", whatItDoes: "Task management and reminders.", whoItHelps: "People with memory or executive function difficulties.", type: "Downloadable app", platform: "Web, Windows, iOS, Android", cost: "Free", offline: "Works offline", href: "https://to-do.microsoft.com/", verified: true, instructions: "Download from app store or use web version." },
      { name: "Visual schedules", description: "Visual scheduling tools for routines.", whatItDoes: "Visual routine support.", whoItHelps: "People with autism or cognitive difficulties.", type: "External guidance", platform: "Cross-platform", cost: "Free or paid", offline: "Varies", href: "https://www.autismspeaks.org/tool-kits", verified: true, instructions: "Search for visual schedule apps; availability varies by region." },
      { name: "Apple Reduce Motion", description: "Reduces motion effects on screen.", whatItDoes: "Motion reduction.", whoItHelps: "People with vestibular or cognitive sensitivities.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT202655", verified: true, instructions: "Settings > Accessibility > Motion > Reduce Motion." },
    ],
  },
  {
    id: "deafblind",
    title: "Deafblind accessibility",
    summary: "Braille, tactile communication and combined sensory support.",
    items: [
      { name: "Braille display support", description: "Guidance for using a Braille display with TalkBack or VoiceOver.", whatItDoes: "Braille output for screen readers.", whoItHelps: "People who are deafblind.", type: "External guidance", platform: "Android and Apple devices", cost: "Hardware required", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/9032010", verified: true, instructions: "Pair the Braille display via Bluetooth, then enable it in accessibility settings." },
      { name: "Helen Keller National Center", description: "Resources and training for people who are deafblind.", whatItDoes: "Deafblind support and training.", whoItHelps: "People who are deafblind.", type: "External service", platform: "Web", cost: "Free services", offline: "Requires internet", href: "https://www.helenkeller.org/hknc/", verified: true, instructions: "Visit the website for resources and contact information." },
      { name: "Sense (UK)", description: "UK charity supporting people who are deafblind.", whatItDoes: "Deafblind support services.", whoItHelps: "People who are deafblind.", type: "External service", platform: "Web", cost: "Free services", offline: "Requires internet", href: "https://www.sense.org.uk/", verified: true, instructions: "Visit the website for support and resources." },
      { name: "Deafblind UK", description: "Support and information for people who are deafblind in the UK.", whatItDoes: "Deafblind information and support.", whoItHelps: "People who are deafblind.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://deafblind.org.uk/", verified: true, instructions: "Visit the website for information and support." },
      { name: "BrailleNote Touch", description: "Braille notetaker with speech and Braille output.", whatItDoes: "Braille notetaker device.", whoItHelps: "People who are deafblind or blind.", type: "External hardware", platform: "Cross-platform", cost: "Paid", offline: "Works offline", href: "https://www.humanware.com/", verified: true, instructions: "Contact HumanWare or an authorised dealer." },
      { name: "Tactile signing and communication", description: "Guidance on tactile communication methods.", whatItDoes: "Tactile communication guidance.", whoItHelps: "People who are deafblind.", type: "External guidance", platform: "Cross-platform", cost: "Free", offline: "Requires internet", href: "https://www.nationaldb.org/", verified: true, instructions: "Visit the National Center on Deaf-Blindness for resources." },
    ],
  },
  {
    id: "photosensitivity-seizure",
    title: "Photosensitivity and seizure-related needs",
    summary: "Motion reduction, colour filters and safe content settings.",
    items: [
      { name: "Reduce Motion (iOS)", description: "Reduces motion effects on screen.", whatItDoes: "Motion reduction.", whoItHelps: "People with photosensitivity or vestibular conditions.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT202655", verified: true, instructions: "Settings > Accessibility > Motion > Reduce Motion." },
      { name: "Reduce Motion (Android)", description: "Reduces animation and motion effects.", whatItDoes: "Motion reduction.", whoItHelps: "People with photosensitivity or vestibular conditions.", type: "Built-in device feature", platform: "Android", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/9078940", verified: true, instructions: "Settings > Accessibility > Remove animations." },
      { name: "Windows animation reduction", description: "Reduces animations in Windows.", whatItDoes: "Animation reduction.", whoItHelps: "People with photosensitivity.", type: "Built-in device feature", platform: "Windows", cost: "Free", offline: "Works offline", href: "https://support.microsoft.com/en-us/windows/change-colors-in-windows-2798244f-3a5f-40e6-9e8f-30c0b291037a", verified: true, instructions: "Settings > Accessibility > Visual effects > Animation effects." },
      { name: "Dark mode", description: "Reduces screen brightness and glare.", whatItDoes: "Dark display mode.", whoItHelps: "People with photosensitivity.", type: "Built-in device feature", platform: "Android, iOS, Windows, Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT210332", verified: true, instructions: "Open device display settings and enable Dark Mode." },
      { name: "Screen dimming", description: "Reduces screen brightness below normal levels.", whatItDoes: "Extra screen dimming.", whoItHelps: "People with photosensitivity.", type: "Built-in device feature", platform: "Android, iOS", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/9078940", verified: true, instructions: "Settings > Display > Brightness, or use accessibility brightness controls." },
      { name: "Epilepsy Foundation", description: "Information and resources on seizure safety.", whatItDoes: "Seizure safety information.", whoItHelps: "People with epilepsy and their families.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.epilepsy.com/", verified: true, instructions: "Visit the website for seizure safety and first aid information." },
      { name: "Seizure-safe content guidelines", description: "Guidelines for creating content that avoids triggering seizures.", whatItDoes: "Content safety guidelines.", whoItHelps: "Content creators and people with photosensitivity.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.w3.org/WAI/WCAG21/Understanding/three-flashes-or-below-threshold.html", verified: true, instructions: "Review WCAG guidelines on flashing content." },
      { name: "Colour filters", description: "Adjust display colours for comfort.", whatItDoes: "Colour adjustment.", whoItHelps: "People with colour sensitivity.", type: "Built-in device feature", platform: "Android, iOS, Windows, Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT207025", verified: true, instructions: "Settings > Accessibility > Display & Text Size > Colour Filters." },
    ],
  },
  {
    id: "temporary-age-related",
    title: "Temporary disabilities and age-related needs",
    summary: "Support for temporary injuries, ageing and changing abilities.",
    items: [
      { name: "Voice control for temporary injury", description: "Control your device by voice when hands are unavailable.", whatItDoes: "Voice-based device control.", whoItHelps: "People with temporary hand or arm injuries.", type: "Built-in device feature", platform: "Android, iOS, Windows, Mac", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/9501140", verified: true, instructions: "Enable Voice Access (Android) or Voice Control (Apple/Windows)." },
      { name: "Large text and display", description: "Increase text and display size for easier reading.", whatItDoes: "Text and display scaling.", whoItHelps: "Older adults and people with low vision.", type: "Built-in device feature", platform: "Android, iOS, Windows, Mac", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/102453", verified: true, instructions: "Settings > Display > Text Size (or Accessibility > Display)." },
      { name: "Magnification for ageing eyes", description: "Zoom in on screen content.", whatItDoes: "Screen magnification.", whoItHelps: "Older adults with declining vision.", type: "Built-in device feature", platform: "Android, iOS, Windows, Mac", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/6006949", verified: true, instructions: "Enable Magnification in accessibility settings." },
      { name: "Voice typing", description: "Dictate text instead of typing.", whatItDoes: "Speech-to-text input.", whoItHelps: "People with temporary hand limitations.", type: "Built-in device feature", platform: "Android, iOS, Windows, Mac", cost: "Free", offline: "Varies", href: "https://support.google.com/gboard/answer/2781851", verified: true, instructions: "Tap the microphone icon on the keyboard." },
      { name: "AARP accessibility resources", description: "Accessibility and technology resources for older adults.", whatItDoes: "Age-related accessibility guidance.", whoItHelps: "Older adults.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.aarp.org/", verified: true, instructions: "Visit aarp.org for resources." },
      { name: "WHO ageing and health", description: "WHO resources on ageing and health.", whatItDoes: "Health and ageing information.", whoItHelps: "Older adults and caregivers.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.who.int/health-topics/ageing", verified: true, instructions: "Visit the WHO website." },
      { name: "One-handed mode", description: "Shrinks screen for easier one-handed use.", whatItDoes: "One-handed screen mode.", whoItHelps: "People with temporary hand limitations.", type: "Built-in device feature", platform: "Android, iOS", cost: "Free", offline: "Works offline", href: "https://support.google.com/pixelphone/answer/9082583", verified: true, instructions: "Settings > System > Gestures > One-handed mode." },
    ],
  },
  {
    id: "multiple-combined",
    title: "Multiple or combined disabilities",
    summary: "Combined tools, custom profiles and rehabilitation services.",
    items: [
      { name: "Combined screen reader and magnification", description: "Use screen reader and magnification together.", whatItDoes: "Combined accessibility tools.", whoItHelps: "People with multiple sensory disabilities.", type: "Built-in device feature", platform: "Android, iOS, Windows, Mac", cost: "Free", offline: "Works offline", href: "https://support.google.com/accessibility/android/answer/6283677", verified: true, instructions: "Enable both TalkBack/VoiceOver and Magnification in settings." },
      { name: "Custom accessibility profiles", description: "Save and switch between accessibility configurations.", whatItDoes: "Accessibility profile management.", whoItHelps: "People with changing needs.", type: "Built-in device feature", platform: "Android, iOS", cost: "Free", offline: "Works offline", href: "https://support.apple.com/en-us/HT212753", verified: true, instructions: "Settings > Accessibility > Accessibility Shortcut." },
      { name: "Rehabilitation services", description: "Professional rehabilitation and assistive technology assessment.", whatItDoes: "Professional AT assessment.", whoItHelps: "People with complex or multiple disabilities.", type: "External service", platform: "Cross-platform", cost: "Varies", offline: "Varies", href: "https://www.who.int/news-room/fact-sheets/detail/assistive-technology", verified: true, instructions: "Contact a local rehabilitation centre or hospital." },
      { name: "ATscale", description: "Global partnership for assistive technology access.", whatItDoes: "Assistive technology access initiatives.", whoItHelps: "People in low-resource settings.", type: "External service", platform: "Web", cost: "Free resources", offline: "Requires internet", href: "https://atscalepartnership.org/", verified: true, instructions: "Visit the website for resources and initiatives." },
      { name: "GDI Hub", description: "Global Disability Innovation Hub research and resources.", whatItDoes: "AT research and innovation.", whoItHelps: "People with disabilities globally.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.disabilityinnovation.com/", verified: true, instructions: "Visit the website for resources." },
      { name: "Multiple disability support organisations", description: "Organisations supporting people with multiple disabilities.", whatItDoes: "Multi-disability support.", whoItHelps: "People with multiple disabilities.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.un.org/development/desa/disabilities/", verified: true, instructions: "Visit the UN disability page for resources." },
    ],
  },
  {
    id: "nigerian-african",
    title: "Nigerian and African accessibility resources",
    summary: "Local organisations, support services and affordable assistive technology.",
    items: [
      { name: "JONAPWD", description: "Joint National Association of Persons with Disabilities (Nigeria).", whatItDoes: "National disability advocacy in Nigeria.", whoItHelps: "People with disabilities in Nigeria.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://jonapwd.org/", verified: true, instructions: "Visit the website for contact information. Verify current contact details before use." },
      { name: "Centre for Citizens with Disabilities (CCD)", description: "Nigerian organisation promoting disability rights.", whatItDoes: "Disability rights advocacy in Nigeria.", whoItHelps: "People with disabilities in Nigeria.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://ccdnigeria.org/", verified: true, instructions: "Visit the website for contact information." },
      { name: "Disability Rights Advocacy Centre (DRAC)", description: "Nigerian disability rights organisation.", whatItDoes: "Disability rights advocacy.", whoItHelps: "People with disabilities in Nigeria.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://drac-ng.org/", verified: true, instructions: "Visit the website for contact information." },
      { name: "Inclusive Friends Association", description: "Nigerian organisation promoting inclusion.", whatItDoes: "Disability inclusion advocacy.", whoItHelps: "People with disabilities in Nigeria.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://inclusivefriends.org/", verified: true, instructions: "Visit the website for contact information." },
      { name: "Lagos State Office for Disability Affairs (LASODA)", description: "Lagos State disability support office.", whatItDoes: "State-level disability support in Lagos.", whoItHelps: "People with disabilities in Lagos State.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://officiallasoda.com/", verified: true, instructions: "Visit the website for services and contact information." },
      { name: "Nigeria Association of the Blind", description: "Association supporting blind people in Nigeria.", whatItDoes: "Blind support and advocacy in Nigeria.", whoItHelps: "People who are blind in Nigeria.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://nigeriaassociationoftheblind.org/", verified: true, instructions: "Visit the website for contact information." },
      { name: "Nigeria National Association of the Deaf", description: "Association supporting deaf people in Nigeria.", whatItDoes: "Deaf support and advocacy in Nigeria.", whoItHelps: "People who are deaf in Nigeria.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://nnadeafhq.org/", verified: true, instructions: "Visit the website for contact information." },
      { name: "Sightsavers Nigeria", description: "Eye health and disability inclusion programmes.", whatItDoes: "Eye health and inclusion programmes.", whoItHelps: "People with visual impairments in Nigeria and Africa.", type: "External service", platform: "Web", cost: "Free services", offline: "Requires internet", href: "https://www.sightsavers.org/", verified: true, instructions: "Visit the website for programmes and contact information." },
      { name: "CBM (Christoffel-Blindenmission)", description: "Disability and inclusion organisation working in Africa.", whatItDoes: "Disability inclusion and eye health.", whoItHelps: "People with disabilities in Africa.", type: "External service", platform: "Web", cost: "Free services", offline: "Requires internet", href: "https://www.cbm.org/", verified: true, instructions: "Visit the website for programmes and contact information." },
      { name: "Leonard Cheshire", description: "Disability and inclusion organisation working globally including Africa.", whatItDoes: "Disability support and inclusion.", whoItHelps: "People with disabilities.", type: "External service", platform: "Web", cost: "Free services", offline: "Requires internet", href: "https://www.leonardcheshire.org/", verified: true, instructions: "Visit the website for programmes and contact information." },
      { name: "African Disability Forum", description: "Pan-African disability rights organisation.", whatItDoes: "Pan-African disability advocacy.", whoItHelps: "People with disabilities in Africa.", type: "External service", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://africandisabilityforum.org/", verified: true, instructions: "Visit the website for information." },
      { name: "UNICEF disability inclusion", description: "UNICEF resources on disability inclusion in education.", whatItDoes: "Disability-inclusive education resources.", whoItHelps: "Children with disabilities and educators.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.unicef.org/disability", verified: true, instructions: "Visit the website for resources." },
      { name: "WHO assistive technology", description: "WHO resources on assistive technology.", whatItDoes: "Global assistive technology information.", whoItHelps: "People with disabilities globally.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.who.int/news-room/fact-sheets/detail/assistive-technology", verified: true, instructions: "Visit the website for information." },
      { name: "Affordable Android accessibility", description: "Low-cost Android devices with built-in accessibility features.", whatItDoes: "Affordable accessible devices.", whoItHelps: "People using lower-cost devices.", type: "External guidance", platform: "Android", cost: "Device cost", offline: "Varies", href: "https://support.google.com/accessibility/android/", verified: true, instructions: "Most Android phones include TalkBack, Magnification and other free features." },
    ],
  },
  {
    id: "general-providers",
    title: "General accessibility providers and standards",
    summary: "Official provider documentation and accessibility standards.",
    items: [
      { name: "W3C Web Accessibility Initiative", description: "Web accessibility standards and guidance.", whatItDoes: "Web accessibility standards.", whoItHelps: "Developers and users.", type: "External guidance", platform: "Web", cost: "Free", offline: "Requires internet", href: "https://www.w3.org/WAI/", verified: true, instructions: "Visit the website for standards and guidance." },
      { name: "Android Accessibility Help", description: "Official Android accessibility help and settings.", whatItDoes: "Android accessibility documentation.", whoItHelps: "Android users.", type: "External guidance", platform: "Android", cost: "Free", offline: "Requires internet", href: "https://support.google.com/accessibility/android/", verified: true, instructions: "Visit the website for help." },
      { name: "Apple Accessibility", description: "Official Apple accessibility features and support.", whatItDoes: "Apple accessibility documentation.", whoItHelps: "Apple users.", type: "External guidance", platform: "Apple devices", cost: "Free", offline: "Requires internet", href: "https://www.apple.com/accessibility/", verified: true, instructions: "Visit the website for features and support." },
      { name: "Microsoft Accessibility", description: "Official Microsoft accessibility features and support.", whatItDoes: "Microsoft accessibility documentation.", whoItHelps: "Windows users.", type: "External guidance", platform: "Windows", cost: "Free", offline: "Requires internet", href: "https://www.microsoft.com/accessibility", verified: true, instructions: "Visit the website for features and support." },
    ],
  },
];

const COST_OPTIONS = ["All", "Free", "Freemium", "Paid"];
const TYPE_OPTIONS = ["All", "Built-in device feature", "Downloadable app", "External service", "External guidance", "External hardware"];
const PLATFORM_OPTIONS = ["All", "Android", "iOS", "Windows", "Mac", "Web", "Cross-platform", "Linux", "ChromeOS"];
const OFFLINE_OPTIONS = ["All", "Works offline", "Requires internet"];

function AccessibilityHub() {
  const { t } = useTranslation();
  const { language } = useAccessibility();
  const { user, loading: authLoading } = useAuth();
  const isAuthenticated = !authLoading && Boolean(user);
  const [requestPage, setRequestPage] = useState("");
  const [requestBarrier, setRequestBarrier] = useState("");
  const [requestAccommodation, setRequestAccommodation] = useState("");
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestStatus, setRequestStatus] = useState("");
  const [requestReference, setRequestReference] = useState("");

  // Filters
  const [filterCategory, setFilterCategory] = useState("All");
  const [filterCost, setFilterCost] = useState("All");
  const [filterType, setFilterType] = useState("All");
  const [filterPlatform, setFilterPlatform] = useState("All");
  const [filterOffline, setFilterOffline] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredGroups = useMemo(() => {
    return RESOURCE_GROUPS
      .filter((group) => filterCategory === "All" || group.id === filterCategory)
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          if (filterCost !== "All" && item.cost !== filterCost && !(filterCost === "Free" && item.cost?.startsWith("Free"))) return false;
          if (filterType !== "All" && item.type !== filterType) return false;
          if (filterPlatform !== "All" && !item.platform.toLowerCase().includes(filterPlatform.toLowerCase())) return false;
          if (filterOffline !== "All") {
            const isOffline = item.offline?.toLowerCase().includes("offline") || item.offline?.toLowerCase().includes("works offline");
            if (filterOffline === "Works offline" && !isOffline) return false;
            if (filterOffline === "Requires internet" && isOffline) return false;
          }
          if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            if (!item.name.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q) && !(item.whatItDoes || "").toLowerCase().includes(q)) return false;
          }
          return true;
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [filterCategory, filterCost, filterType, filterPlatform, filterOffline, searchQuery]);

  const requestDraft = [
    t("accessibilityHubRequestTitle"),
    "",
    `${t("accessibilityHubPageLabel")}: ${requestPage}`,
    `${t("accessibilityHubBarrierLabel")}: ${requestBarrier}`,
    `${t("accessibilityHubAccommodationLabel")}: ${requestAccommodation}`,
  ].join("\n");

  async function copySupportRequest() {
    if (!requestDraft.trim()) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(requestDraft);
      setRequestStatus(t("accessibilityHubCopied"));
    } catch {
      setRequestStatus(t("accessibilityHubCopyFailed"));
    }
  }

  async function submitAccessibilityRequest(event) {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      setRequestStatus(t("accessibilityHubSignInRequired"));
      return;
    }
    if (requestBarrier.trim().length < 15) {
      setRequestStatus(t("accessibilityHubBarrierTooShort"));
      return;
    }
    setRequestBusy(true);
    setRequestStatus("");
    setRequestReference("");
    try {
      const created = await addDoc(collection(db, "accessibilityRequests"), {
        userId: user.uid,
        language,
        page: requestPage.trim().slice(0, 160),
        barrier: requestBarrier.trim().slice(0, 3000),
        accommodation: requestAccommodation.trim().slice(0, 1500),
        status: "submitted",
        createdAt: serverTimestamp(),
      });
      setRequestReference(created.id);
      setRequestPage("");
      setRequestBarrier("");
      setRequestAccommodation("");
      setRequestStatus(t("accessibilityHubRequestSubmitted"));
    } catch (error) {
      console.error("Accessibility support request could not be submitted:", error);
      setRequestStatus(t("accessibilityHubRequestFailed"));
    } finally {
      setRequestBusy(false);
    }
  }

  const hubContent = (
    <main id="accessibility-hub-main" style={styles.shell} aria-labelledby="accessibility-hub-title">
      <nav aria-label={t("accessibilityHubQuickAccessTitle")} style={styles.topNav}>
        <Link to="/" style={styles.topLink}>Inclura</Link>
        {isAuthenticated ? (
          <Link to="/profile" style={styles.topLink}>← {t("returnDashboard", { defaultValue: "Back to dashboard" })}</Link>
        ) : (
          <Link to="/login" style={styles.topLink}>{t("login")}</Link>
        )}
      </nav>
      <div style={styles.page}>
        <header style={styles.header}>
          <h1 id="accessibility-hub-title" style={styles.heading}>
            <span aria-hidden="true">♿ </span>{t("accessibilityHubTitle")}
          </h1>
          <p style={styles.intro}>{t("accessibilityHubIntro")}</p>
        </header>

        <section aria-labelledby="accessibility-settings-heading" style={styles.content}>
          <h2 id="accessibility-settings-heading" style={styles.sectionTitle}>{t("accessibilityDisplayLanguage")}</h2>
          <AccessibilitySettings />
        </section>

        <section aria-labelledby="accessibility-quick-access-heading" style={styles.panel}>
          <h2 id="accessibility-quick-access-heading" style={styles.sectionTitle}>{t("accessibilityHubQuickAccessTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubQuickAccessDesc")}</p>
          <nav aria-label={t("accessibilityHubQuickAccessTitle")} style={styles.links}>
            <Link to="/sos" style={styles.emergencyLink}>{t("accessibilityHubSos")}</Link>
            <Link to="/messages" style={styles.link}>{t("accessibilityHubMessages")}</Link>
            <Link to="/community-alerts" style={styles.link}>{t("accessibilityHubCommunity")}</Link>
            <Link to="/profile" style={styles.link}>{t("accessibilityHubProfile")}</Link>
          </nav>
        </section>

        <section aria-labelledby="accessibility-community-heading" style={styles.panel}>
          <h2 id="accessibility-community-heading" style={styles.sectionTitle}>{t("accessibilityHubCommunityTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubCommunityDesc")}</p>
          <nav aria-label={t("accessibilityHubCommunityTitle")} style={styles.links}>
            <Link to="/messages" style={styles.link}>{t("accessibilityHubMessages")}</Link>
            <Link to="/community-alerts" style={styles.link}>{t("accessibilityHubCommunity")}</Link>
          </nav>
        </section>

        <section aria-labelledby="accessibility-emergency-heading" style={styles.emergencyPanel}>
          <h2 id="accessibility-emergency-heading" style={styles.sectionTitle}>{t("accessibilityHubEmergencyTitle")}</h2>
          <p style={styles.emergencyNote}>{t("accessibilityHubEmergencyNote")}</p>
          <Link to="/sos" style={styles.emergencyLink}>{t("accessibilityHubSos")}</Link>
        </section>

        <section aria-labelledby="accessibility-keyboard-heading" style={styles.panel}>
          <h2 id="accessibility-keyboard-heading" style={styles.sectionTitle}>{t("accessibilityHubKeyboardTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubKeyboardDesc")}</p>
        </section>

        <section aria-labelledby="accessibility-request-heading" style={styles.panel}>
          <h2 id="accessibility-request-heading" style={styles.sectionTitle}>{t("accessibilityHubRequestTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubRequestDesc")}</p>
          <p role="note" style={styles.privacyNote}>{t("accessibilityHubPrivacyNote")}</p>
          <form onSubmit={submitAccessibilityRequest} style={styles.requestForm}>
            <label htmlFor="inclura-request-page" style={styles.label}>{t("accessibilityHubPageLabel")}</label>
            <input id="inclura-request-page" value={requestPage} onChange={(event) => setRequestPage(event.target.value)} maxLength={160} style={styles.input} />
            <label htmlFor="inclura-request-barrier" style={styles.label}>{t("accessibilityHubBarrierLabel")}</label>
            <textarea id="inclura-request-barrier" value={requestBarrier} onChange={(event) => setRequestBarrier(event.target.value)} minLength={15} maxLength={3000} rows={5} required style={styles.textarea} />
            <label htmlFor="inclura-request-accommodation" style={styles.label}>{t("accessibilityHubAccommodationLabel")}</label>
            <textarea id="inclura-request-accommodation" value={requestAccommodation} onChange={(event) => setRequestAccommodation(event.target.value)} maxLength={1500} rows={3} style={styles.textarea} />
            <div style={styles.requestActions}>
              <button type="submit" disabled={requestBusy} style={styles.button}>
                {requestBusy ? t("savingAccessibility") : t("accessibilityHubSubmitRequest")}
              </button>
              <button type="button" onClick={copySupportRequest} style={styles.secondaryButton}>{t("accessibilityHubCopyRequest")}</button>
            </div>
          </form>
          <p role="status" aria-live="polite" style={styles.status}>{requestStatus}</p>
          {requestReference && <p style={styles.reference}>{t("accessibilityHubRequestReference")}: <code>{requestReference}</code></p>}
        </section>

        <section aria-labelledby="accessibility-settings-guide-heading" style={styles.panel}>
          <h2 id="accessibility-settings-guide-heading" style={styles.sectionTitle}>
            {t("accessibilityHubDeviceSettingsTitle", { defaultValue: "How to open device accessibility settings" })}
          </h2>
          <p style={styles.description}>
            {t("accessibilityHubDeviceSettingsDesc", { defaultValue: "Inclura does not replace these tools. Open the settings on your device and turn on the feature you need." })}
          </p>
          <ul style={styles.resourceList}>
            <li>Android: Settings &gt; Accessibility.</li>
            <li>iPhone or iPad: Settings &gt; Accessibility.</li>
            <li>Windows: Settings &gt; Accessibility.</li>
            <li>Mac: System Settings &gt; Accessibility.</li>
            <li>Chromebook: Settings &gt; Accessibility.</li>
          </ul>
        </section>

        {/* Filters */}
        <section aria-labelledby="accessibility-filters-heading" style={styles.panel}>
          <h2 id="accessibility-filters-heading" style={styles.sectionTitle}>Find resources</h2>
          <div style={styles.filterRow}>
            <input
              type="search"
              placeholder="Search resources..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={styles.input}
              aria-label="Search resources"
            />
          </div>
          <div style={styles.filterRow}>
            <label style={styles.filterLabel}>
              Category
              <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} style={styles.select}>
                <option value="All">All categories</option>
                {RESOURCE_GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>{g.title}</option>
                ))}
              </select>
            </label>
            <label style={styles.filterLabel}>
              Cost
              <select value={filterCost} onChange={(e) => setFilterCost(e.target.value)} style={styles.select}>
                {COST_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
            <label style={styles.filterLabel}>
              Type
              <select value={filterType} onChange={(e) => setFilterType(e.target.value)} style={styles.select}>
                {TYPE_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
            <label style={styles.filterLabel}>
              Platform
              <select value={filterPlatform} onChange={(e) => setFilterPlatform(e.target.value)} style={styles.select}>
                {PLATFORM_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
            <label style={styles.filterLabel}>
              Availability
              <select value={filterOffline} onChange={(e) => setFilterOffline(e.target.value)} style={styles.select}>
                {OFFLINE_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
          </div>
        </section>

        <section aria-labelledby="accessibility-resources-heading" style={styles.panel}>
          <h2 id="accessibility-resources-heading" style={styles.sectionTitle}>{t("accessibilityHubResourcesTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubResourcesDesc")}</p>
          <p style={styles.description}>
            {t("accessibilityHubResourceNote", { defaultValue: "These are trusted provider tools. Inclura helps you find and use them; it does not provide the assistive technology itself." })}
          </p>
          <p style={styles.description}>
            Verified resources are marked. Resources marked as unverified should be checked on the provider's official website before use.
          </p>
          {filteredGroups.length === 0 && (
            <p style={styles.description}>No resources match the selected filters.</p>
          )}
          {filteredGroups.map((group) => (
            <section key={group.id} aria-labelledby={group.id} style={styles.resourceGroup}>
              <h3 id={group.id} style={styles.groupTitle}>{group.title}</h3>
              <p style={styles.groupSummary}>{group.summary}</p>
              <ul style={styles.resourceList}>
                {group.items.map((item) => (
                  <li key={item.name} style={styles.resourceItem}>
                    <div style={styles.resourceHeader}>
                      <a
                        href={item.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={styles.resourceLink}
                        aria-label={`${item.name}: ${item.description}`}
                      >
                        {item.name}
                      </a>
                      {item.verified ? (
                        <span style={styles.verifiedBadge} aria-label="Verified">✓ Verified</span>
                      ) : (
                        <span style={styles.unverifiedBadge} aria-label="Unverified">? Unverified</span>
                      )}
                    </div>
                    <span style={styles.resourceType}>{item.type}</span>
                    <span style={styles.resourcePlatform}>{item.platform}</span>
                    <span style={styles.resourceMeta}>{item.cost} · {item.offline}</span>
                    <p style={styles.resourceDescription}>{item.description}</p>
                    <p style={styles.resourceDetail}><strong>What it does:</strong> {item.whatItDoes}</p>
                    <p style={styles.resourceDetail}><strong>Who it helps:</strong> {item.whoItHelps}</p>
                    <p style={styles.resourceDetail}><strong>How to access:</strong> {item.instructions}</p>
                    {item.availability && <p style={styles.resourceDetail}><strong>Availability:</strong> {item.availability}</p>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </section>
      </div>
    </main>
  );

  return isAuthenticated ? (
    <DashboardLayout>{hubContent}</DashboardLayout>
  ) : hubContent;
}

const styles = {
  shell: { minHeight: "100vh", background: "#020617", padding: "12px 16px 32px", boxSizing: "border-box" },
  topNav: { maxWidth: "1100px", margin: "0 auto", display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "center", minHeight: "48px" },
  topLink: { color: "#99f6e4", fontWeight: 700, minHeight: "44px", display: "inline-flex", alignItems: "center", padding: "8px 12px", textDecoration: "underline" },
  page: { color: "white", maxWidth: "1100px", margin: "0 auto", padding: "20px", display: "grid", gap: "18px" },
  header: { marginBottom: "4px" },
  heading: { margin: "0 0 12px", fontSize: "clamp(24px, 4vw, 32px)" },
  intro: { color: "#cbd5e1", lineHeight: 1.6, margin: 0 },
  content: { border: "1px solid #334155", borderRadius: "16px", padding: "20px", background: "#020617" },
  panel: { border: "1px solid #334155", borderRadius: "16px", padding: "20px", background: "#0f172a" },
  emergencyPanel: { border: "2px solid #b91c1c", borderRadius: "16px", padding: "20px", background: "#1c1014" },
  sectionTitle: { margin: "0 0 10px", fontSize: "19px" },
  groupTitle: { margin: "18px 0 4px", fontSize: "17px", color: "#facc15" },
  groupSummary: { color: "#94a3b8", fontSize: "13px", margin: "0 0 10px", fontStyle: "italic" },
  description: { color: "#cbd5e1", lineHeight: 1.6, margin: "0 0 14px" },
  links: { display: "flex", flexWrap: "wrap", gap: "10px" },
  link: { display: "inline-flex", alignItems: "center", minHeight: "44px", padding: "10px 14px", borderRadius: "10px", border: "1px solid #0f766e", color: "#99f6e4", textDecoration: "underline", fontWeight: 700 },
  emergencyLink: { display: "inline-flex", alignItems: "center", minHeight: "44px", padding: "10px 14px", borderRadius: "10px", border: "2px solid #fca5a5", background: "#7f1d1d", color: "#fff", textDecoration: "underline", fontWeight: 800 },
  emergencyNote: { marginTop: "14px", padding: "12px", borderRadius: "10px", background: "#422006", color: "#fef3c7", lineHeight: 1.6 },
  label: { display: "block", fontWeight: 700, margin: "12px 0 8px" },
  requestForm: { display: "grid", gap: "6px" },
  input: { width: "100%", minHeight: "44px", padding: "10px 12px", borderRadius: "10px", border: "1px solid #64748b", background: "#020617", color: "#fff", font: "inherit" },
  select: { width: "100%", minHeight: "44px", padding: "10px 12px", borderRadius: "10px", border: "1px solid #64748b", background: "#020617", color: "#fff", font: "inherit" },
  filterRow: { display: "flex", flexWrap: "wrap", gap: "12px", marginBottom: "12px" },
  filterLabel: { display: "grid", gap: "4px", fontWeight: 700, fontSize: "13px", color: "#cbd5e1", flex: "1 1 160px" },
  requestActions: { display: "flex", flexWrap: "wrap", gap: "10px" },
  secondaryButton: { marginTop: "12px", minHeight: "44px", padding: "10px 16px", borderRadius: "10px", border: "1px solid #94a3b8", background: "#1e293b", color: "#fff", fontWeight: 700, cursor: "pointer" },
  reference: { color: "#99f6e4", overflowWrap: "anywhere", marginTop: "8px" },
  privacyNote: { color: "#fde68a", background: "#422006", padding: "10px 12px", borderRadius: "8px", lineHeight: 1.5 },
  textarea: { display: "block", width: "100%", minHeight: "110px", resize: "vertical", padding: "12px", borderRadius: "10px", border: "1px solid #64748b", background: "#020617", color: "#fff", font: "inherit", lineHeight: 1.5 },
  button: { marginTop: "12px", minHeight: "44px", padding: "10px 16px", borderRadius: "10px", border: "1px solid #5eead4", background: "#134e4a", color: "#fff", fontWeight: 700, cursor: "pointer" },
  status: { minHeight: "22px", marginTop: "8px", color: "#99f6e4" },
  resourceGroup: { marginTop: "16px" },
  resourceList: { paddingLeft: "22px", display: "grid", gap: "16px", lineHeight: 1.6 },
  resourceItem: { display: "grid", gap: "4px", borderBottom: "1px solid #1e293b", paddingBottom: "12px" },
  resourceHeader: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" },
  resourceLink: { color: "#5eead4", fontWeight: 700, textDecoration: "underline", minHeight: "44px", display: "inline-flex", alignItems: "center", outline: "2px solid transparent", outlineOffset: "2px" },
  verifiedBadge: { color: "#86efac", fontSize: "12px", fontWeight: 700, border: "1px solid #16a34a", borderRadius: "999px", padding: "2px 8px" },
  unverifiedBadge: { color: "#fde68a", fontSize: "12px", fontWeight: 700, border: "1px solid #ca8a04", borderRadius: "999px", padding: "2px 8px" },
  resourceType: { color: "#facc15", fontSize: "13px", fontWeight: 700 },
  resourcePlatform: { color: "#94a3b8", fontSize: "13px" },
  resourceMeta: { color: "#64748b", fontSize: "12px" },
  resourceDescription: { color: "#cbd5e1", margin: 0, lineHeight: 1.5 },
  resourceDetail: { color: "#cbd5e1", margin: 0, lineHeight: 1.5, fontSize: "14px" },
};

export default AccessibilityHub;
