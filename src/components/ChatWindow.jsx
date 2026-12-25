import {
  useEffect,
  useRef,
  useState,
} from "react";

import { useTranslation } from "react-i18next";

import {
  addDoc,
  collection,
  serverTimestamp,
  doc,
  updateDoc,
  runTransaction,
} from "firebase/firestore";

import {
  ref,
  uploadBytes,
  getDownloadURL,
} from "firebase/storage";

import {
  db,
  auth,
  storage,
} from "../firebase";

import {
  translateText,
  saveTranslation,
} from "../translation/textTranslator";

import {
  useAccessibility,
} from "../context/AccessibilityProvider";

import {
  applyChatMessageSendTransaction,
  buildMessageSendIdentity,
  getAttachmentContentFingerprint,
  shouldReusePendingSendIdentity,
} from "../utils/messageUnread";


function ChatWindow({
  selectedChat,
  messages,
  onBack,
}) {

  const { t, i18n } =
    useTranslation();

  const {
    accessibilityProfile,
    effectiveVoiceEnabled,
    fontScale,
    highContrast,
    reducedMotion,
  } = useAccessibility();


  // ============================================================
  // ACCESSIBILITY PROFILE
  // ============================================================

  const visualImpairmentEnabled =
    Boolean(
      accessibilityProfile?.blind ||
      accessibilityProfile?.lowVision
    );


  // ============================================================
  // MESSAGE STATE
  // ============================================================

  const [text, setText] =
    useState("");

  const [recording, setRecording] =
    useState(false);

  const [isSending, setIsSending] =
    useState(false);

  const [isUploadingImage, setIsUploadingImage] =
    useState(false);

  const [isUploadingAttachment, setIsUploadingAttachment] =
    useState(false);

  const [speaking, setSpeaking] =
    useState(false);

  const [speechSupported, setSpeechSupported] =
    useState(false);

  const [showEmojiPicker, setShowEmojiPicker] =
    useState(false);

  const [showAttachmentMenu, setShowAttachmentMenu] =
    useState(false);

  const [chatError, setChatError] =
    useState(null);

  const [translatingMessages, setTranslatingMessages] =
    useState({});

  const [messageTranslations, setMessageTranslations] =
    useState({});

  const [translatedMessages, setTranslatedMessages] =
    useState({});


  // ============================================================
  // REFS
  // ============================================================

  const recognitionRef =
    useRef(null);

  const mediaRecorderRef =
    useRef(null);

  const mediaStreamRef =
    useRef(null);

  const messagesEndRef =
    useRef(null);

  const typingTimeoutRef =
    useRef(null);

  const imageInputRef =
    useRef(null);

  const videoInputRef =
    useRef(null);

  const documentInputRef =
    useRef(null);

  const errorCounterRef =
    useRef(0);

  const emojiButtonRef =
    useRef(null);

  const attachmentButtonRef =
    useRef(null);

  const emojiPickerRef =
    useRef(null);

  const attachmentMenuRef =
    useRef(null);

  /*
   * Tracks messages that have already been
   * seen by this ChatWindow instance.
   *
   * This prevents existing messages from
   * being read aloud when the conversation
   * first opens.
   */
  const seenMessageIdsRef =
    useRef(new Set());

  /*
   * Tracks the currently selected
   * conversation so the seen-message
   * tracking can reset when the user
   * switches chats.
   */
  const trackedChatIdRef =
    useRef(null);


  /*
   * Locks an active voice recording to
   * the chat and user that started it.
   *
   * This prevents a recording from being
   * uploaded into another conversation if
   * the selected chat changes while recording.
   */
  const recordingContextRef =
    useRef(null);

  /*
   * Tracks an in-flight or ambiguously failed send so a retry reuses
   * the original message identity instead of creating a duplicate.
   */
  const pendingSendRef =
    useRef(null);


  // ============================================================
  // ACTIVE LANGUAGE
  // ============================================================

  const activeLanguage =
    String(
      i18n.language || "en"
    )
      .trim()
      .toLowerCase();


  // ============================================================
  // EMOJI LIST
  // ============================================================

  const emojis = [
    "😀",
    "😃",
    "😄",
    "😁",
    "😆",
    "😅",
    "😂",
    "🤣",
    "😊",
    "😇",
    "🙂",
    "🙃",
    "😉",
    "😌",
    "😍",
    "🥰",
    "😘",
    "😗",
    "😙",
    "😚",
    "😋",
    "😛",
    "😝",
    "😜",
    "🤪",
    "🤨",
    "🧐",
    "🤓",
    "😎",
    "🤩",
    "🥳",
    "😏",
    "😒",
    "😞",
    "😔",
    "😟",
    "😕",
    "🙁",
    "☹️",
    "😣",
    "😖",
    "😫",
    "😩",
    "🥺",
    "😢",
    "😭",
    "😤",
    "😠",
    "😡",
    "🤬",
    "🤯",
    "😳",
    "🥵",
    "🥶",
    "😱",
    "😨",
    "😰",
    "😥",
    "😓",
    "🤗",
    "🤔",
    "🫡",
    "🤭",
    "🤫",
    "🤥",
    "😶",
    "😐",
    "😑",
    "😬",
    "🙄",
    "😯",
    "😦",
    "😧",
    "😮",
    "😲",
    "🥱",
    "😴",
    "🤤",
    "😪",
    "😵",
    "🤐",
    "🥴",
    "🤢",
    "🤮",
    "🤧",
    "😷",
    "🤒",
    "🤕",
    "👍",
    "👎",
    "👌",
    "✌️",
    "🤞",
    "🤟",
    "🤘",
    "🤙",
    "👏",
    "🙌",
    "👐",
    "🤝",
    "🙏",
    "❤️",
    "🧡",
    "💛",
    "💚",
    "💙",
    "💜",
    "🖤",
    "🤍",
    "🤎",
    "💔",
    "💕",
    "💯",
    "🔥",
    "✨",
    "🎉",
    "🎊",
    "⭐",
    "🌟",
    "💫",
    "✅",
    "❌",
    "⚠️",
  ];


  // ============================================================
  // EMOJI PICKER ACCESSIBILITY
  // ============================================================

  useEffect(() => {

    if (!showEmojiPicker) {

      return undefined;

    }

    const focusFirst = () => {

      const buttons =
        emojiPickerRef.current?.querySelectorAll(
          "button"
        );

      if (
        buttons &&
        buttons.length > 0
      ) {

        buttons[0].focus();

      }

    };

    const raf =
      requestAnimationFrame(
        focusFirst
      );

    const handleKeys = (event) => {

      if (
        event.key === "Escape"
      ) {

        event.preventDefault();
        setShowEmojiPicker(false);

      }

    };

    window.addEventListener(
      "keydown",
      handleKeys
    );

    const handlePointer = (event) => {

      if (
        emojiPickerRef.current &&
        !emojiPickerRef.current.contains(
          event.target
        ) &&
        !emojiButtonRef.current?.contains(
          event.target
        )
      ) {

        setShowEmojiPicker(
          false
        );

      }

    };

    document.addEventListener(
      "mousedown",
      handlePointer
    );

    document.addEventListener(
      "touchstart",
      handlePointer
    );

    return () => {

      cancelAnimationFrame(
        raf
      );

      window.removeEventListener(
        "keydown",
        handleKeys
      );

      document.removeEventListener(
        "mousedown",
        handlePointer
      );

      document.removeEventListener(
        "touchstart",
        handlePointer
      );

      emojiButtonRef.current?.focus();

    };

  }, [showEmojiPicker]);


  // ============================================================
  // ATTACHMENT MENU ACCESSIBILITY
  // ============================================================

  useEffect(() => {

    if (!showAttachmentMenu) {

      return undefined;

    }

    const focusFirst = () => {

      const items =
        attachmentMenuRef.current?.querySelectorAll(
          '[role="menuitem"]'
        );

      if (
        items &&
        items.length > 0
      ) {

        const firstEnabled =
          Array.from(
            items
          ).find(
            (item) =>
              !item.disabled
          );

        firstEnabled?.focus();

      }

    };

    const raf =
      requestAnimationFrame(
        focusFirst
      );

    const handleKeys = (event) => {

      if (
        event.key === "Escape"
      ) {

        event.preventDefault();
        setShowAttachmentMenu(false);
        return;

      }

      if (
        !attachmentMenuRef.current
      ) {

        return;

      }

      const items = Array.from(
        attachmentMenuRef.current.querySelectorAll(
          '[role="menuitem"]'
        )
      ).filter(
        (item) =>
          !item.disabled
      );

      if (
        items.length === 0
      ) {

        return;

      }

      const currentIndex =
        items.indexOf(
          document.activeElement
        );

      if (
        event.key === "ArrowDown"
      ) {

        event.preventDefault();

        const nextIndex =
          currentIndex < 0
            ? 0
            : (
                currentIndex + 1
              ) % items.length;

        items[
          nextIndex
        ].focus();

      } else if (
        event.key === "ArrowUp"
      ) {

        event.preventDefault();

        const nextIndex =
          currentIndex <= 0
            ? items.length - 1
            : currentIndex - 1;

        items[
          nextIndex
        ].focus();

      } else if (
        event.key === "Home"
      ) {

        event.preventDefault();
        items[0].focus();

      } else if (
        event.key === "End"
      ) {

        event.preventDefault();
        items[
          items.length - 1
        ].focus();

      }

    };

    window.addEventListener(
      "keydown",
      handleKeys
    );

    const handlePointer = (event) => {

      if (
        attachmentMenuRef.current &&
        !attachmentMenuRef.current.contains(
          event.target
        ) &&
        !attachmentButtonRef.current?.contains(
          event.target
        )
      ) {

        setShowAttachmentMenu(
          false
        );

      }

    };

    document.addEventListener(
      "mousedown",
      handlePointer
    );

    document.addEventListener(
      "touchstart",
      handlePointer
    );

    return () => {

      cancelAnimationFrame(
        raf
      );

      window.removeEventListener(
        "keydown",
        handleKeys
      );

      document.removeEventListener(
        "mousedown",
        handlePointer
      );

      document.removeEventListener(
        "touchstart",
        handlePointer
      );

      attachmentButtonRef.current?.focus();

    };

  }, [showAttachmentMenu]);


  // ============================================================
  // AUTO-SCROLL TO LATEST MESSAGE
  // ============================================================

  useEffect(() => {

    messagesEndRef.current?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
    });

  }, [messages, reducedMotion]);


  // ============================================================
  // RESET MESSAGE TRACKING WHEN CHAT CHANGES
  // ============================================================

  useEffect(() => {

    const chatId =
      selectedChat?.id || null;

    if (
      trackedChatIdRef.current !==
      chatId
    ) {

      trackedChatIdRef.current =
        chatId;

      seenMessageIdsRef.current =
        new Set(
          messages
            .filter(
              (message) =>
                Boolean(message?.id)
            )
            .map(
              (message) =>
                message.id
            )
        );

    }

  }, [
    selectedChat?.id,
    messages,
  ]);


  // ============================================================
  // PROFILE-DRIVEN READ ALOUD
  // ============================================================

  useEffect(() => {

    /*
     * Read-aloud is intentionally controlled
     * by BOTH the accessibility profile and
     * the user's Voice Guidance setting.
     *
     * Selecting Visual Impairment alone does
     * not automatically produce audio.
     */
    if (
      !visualImpairmentEnabled ||
      !effectiveVoiceEnabled
    ) {

      return;

    }

    if (
      typeof window === "undefined" ||
      !window.speechSynthesis
    ) {

      return;

    }

    const currentUserId =
      auth.currentUser?.uid;

    if (!currentUserId) {

      return;

    }

    const newMessages =
      messages.filter(
        (message) => {

          if (
            !message?.id ||
            !message?.text
          ) {

            return false;

          }

          if (
            seenMessageIdsRef.current.has(
              message.id
            )
          ) {

            return false;

          }

          return (
            message.senderId !==
            currentUserId
          );

        }
      );


    messages.forEach(
      (message) => {

        if (
          message?.id
        ) {

          seenMessageIdsRef.current.add(
            message.id
          );

        }

      }
    );


    if (
      newMessages.length === 0
    ) {

      return;

    }


    const latestMessage =
      newMessages[
        newMessages.length - 1
      ];

    const messageText =
      latestMessage.text.trim();

    if (!messageText) {

      return;

    }


    window.speechSynthesis.cancel();

    const utterance =
      new SpeechSynthesisUtterance(
        messageText
      );

    const languageMap = {
      en: "en-US",
      yo: "yo-NG",
      ig: "ig-NG",
      ha: "ha-NG",
      fr: "fr-FR",
      es: "es-ES",
      pt: "pt-PT",
      sw: "sw-KE",
      ar: "ar-SA",
      zh: "zh-CN",
    };

    utterance.lang =
      languageMap[
        activeLanguage
      ] ||
      "en-US";

    utterance.onstart =
      () => {

        setSpeaking(true);

      };

    utterance.onend =
      () => {

        setSpeaking(false);

      };

    utterance.onerror =
      () => {

        setSpeaking(false);

      };

    window.speechSynthesis.speak(
      utterance
    );

  }, [
    messages,
    visualImpairmentEnabled,
    effectiveVoiceEnabled,
    activeLanguage,
  ]);


  // ============================================================
  // LOAD EXISTING MESSAGE TRANSLATIONS
  // ============================================================

  useEffect(() => {

    const loadedTranslations = {};
    const loadedTranslatedStates = {};

    messages.forEach((message) => {

      if (!message?.id) {
        return;
      }

      if (
        message.translatedText &&
        typeof message.translatedText ===
          "object"
      ) {

        loadedTranslations[message.id] = {
          ...message.translatedText,
        };

        const existingTranslation =
          message.translatedText[
            activeLanguage
          ];

        if (
          typeof existingTranslation ===
            "string" &&
          existingTranslation.trim()
        ) {

          loadedTranslatedStates[
            message.id
          ] = false;

        }

      }

    });

    setMessageTranslations(
      loadedTranslations
    );

    setTranslatedMessages(
      loadedTranslatedStates
    );

  }, [
    messages,
    activeLanguage,
  ]);


  // ============================================================
  // CHECK SPEECH RECOGNITION SUPPORT
  // ============================================================

  useEffect(() => {

    if (
      typeof window === "undefined"
    ) {
      return;
    }

    const SpeechRecognition =
      window.SpeechRecognition ||
      window.webkitSpeechRecognition;

    setSpeechSupported(
      Boolean(
        SpeechRecognition
      )
    );

  }, []);


  // ============================================================
  // CLEAN UP SPEECH, TYPING, RECORDING
  // ============================================================

  useEffect(() => {

    return () => {

      if (
        recognitionRef.current
      ) {

        try {

          recognitionRef.current.stop();

        } catch (error) {

          console.warn(
            "Speech recognition cleanup error:",
            error
          );

        }

        recognitionRef.current =
          null;

      }


      if (
        typingTimeoutRef.current
      ) {

        clearTimeout(
          typingTimeoutRef.current
        );

        typingTimeoutRef.current =
          null;

      }


      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !==
          "inactive"
      ) {

        try {

          mediaRecorderRef.current.stop();

        } catch (error) {

          console.warn(
            "Media recorder cleanup error:",
            error
          );

        }

      }


      if (
        mediaStreamRef.current
      ) {

        mediaStreamRef.current
          .getTracks()
          .forEach(
            (track) =>
              track.stop()
          );

        mediaStreamRef.current =
          null;

      }


      recordingContextRef.current =
        null;


      if (
        typeof window !== "undefined" &&
        window.speechSynthesis
      ) {

        window.speechSynthesis.cancel();

      }

    };

  }, []);


  // ============================================================
  // UPDATE TYPING STATUS
  // ============================================================

  async function updateTypingStatus(
    isTyping
  ) {

    if (
      !selectedChat ||
      !auth.currentUser
    ) {

      return;

    }

    try {

      await updateDoc(
        doc(
          db,
          "chats",
          selectedChat.id
        ),
        {
          typing:
            isTyping,

          typingUser:
            isTyping
              ? auth.currentUser.uid
              : "",
        }
      );

    } catch (error) {

      console.error(
        "Chat typing status error:",
        error
      );

    }

  }


  // ============================================================
  // UPDATE CONVERSATION PREVIEW
  // ============================================================

  async function updateConversationPreview(
    chatId,
    preview
  ) {

    if (
      !chatId ||
      !auth.currentUser
    ) {

      return;

    }

    try {

      await updateDoc(
        doc(
          db,
          "chats",
          chatId
        ),
        {
          lastMessage:
            preview,

          lastSenderId:
            auth.currentUser.uid,

          updatedAt:
            serverTimestamp(),
        }
      );

    } catch (error) {

      /*
       * The message itself has already been
       * saved successfully. A preview update
       * must never turn a successful send into
       * a failed send.
       */
      console.error(
        "Conversation preview update error:",
        error
      );

    }

  }


  // ============================================================
  // PENDING SEND IDENTITY
  // ============================================================

  function getPendingMessageRef(
    identity
  ) {

    if (
      shouldReusePendingSendIdentity(
        pendingSendRef.current,
        identity
      )
    ) {

      return pendingSendRef.current.messageRef;

    }

    const messageRef =
      doc(
        collection(
          db,
          "chats",
          identity.chatId,
          "messages"
        )
      );

    pendingSendRef.current = {
      ...identity,
      messageRef,
    };

    return messageRef;

  }

  function clearPendingMessageRef(
    messageRef
  ) {

    if (
      pendingSendRef.current?.messageRef ===
      messageRef
    ) {

      pendingSendRef.current = null;

    }

  }


  // ============================================================
  // SEND CHAT MESSAGE TRANSACTION
  // ============================================================

  async function sendChatMessageTransaction(
    chatId,
    messageRef,
    messageData
  ) {

    if (
      !chatId ||
      !messageRef ||
      !auth.currentUser
    ) {

      return;

    }

    const senderId =
      auth.currentUser.uid;

    const chatRef =
      doc(
        db,
        "chats",
        chatId
      );

    await runTransaction(
      db,
      async (transaction) => {

        await applyChatMessageSendTransaction({
          transaction,
          chatRef,
          messageRef,
          messageData,
          senderId,
          createdAt:
            serverTimestamp(),
          updatedAt:
            serverTimestamp(),
        });

      }
    );

  }

  // ============================================================
  // HANDLE TEXT INPUT
  // ============================================================

  function handleInputChange(
    event
  ) {

    const value =
      event.target.value;

    setText(value);

    updateTypingStatus(
      value.trim().length > 0
    );

    if (
      typingTimeoutRef.current
    ) {

      clearTimeout(
        typingTimeoutRef.current
      );

    }

    if (
      value.trim().length > 0
    ) {

      typingTimeoutRef.current =
        setTimeout(() => {

          updateTypingStatus(
            false
          );

        }, 1500);

    }

  }


  // ============================================================
  // SEND TEXT MESSAGE
  // ============================================================

  async function sendMessage() {

    if (
      isSending ||
      !selectedChat ||
      !auth.currentUser ||
      !text.trim()
    ) {

      return;

    }

    const messageText =
      text.trim();

    setIsSending(true);

    try {

      // Reuse the original message identity for an ambiguous retry.
      const sendIdentity =
        buildMessageSendIdentity({
          chatId:
            selectedChat.id,
          messageType:
            "text",
          text:
            messageText,
        });

      const messageRef =
        getPendingMessageRef(
          sendIdentity
        );

      await sendChatMessageTransaction(
        selectedChat.id,
        messageRef,
        {
          text:
            messageText,

          messageType:
            "text",
        }
      );

      await updateConversationPreview(
        selectedChat.id,
        messageText
      );

      await updateTypingStatus(
        false
      );

      if (
        typingTimeoutRef.current
      ) {

        clearTimeout(
          typingTimeoutRef.current
        );

        typingTimeoutRef.current =
          null;

      }

      setText("");

      // The send committed successfully; drop the pending identity.
      clearPendingMessageRef(
        messageRef
      );

    } catch (error) {

      console.error(
        "Send message error:",
        error
      );

      showChatError(
        error?.message ||
          t(
            "messageSendError",
            {
              defaultValue:
                "Unable to send message.",
            }
          )
      );

    } finally {

      setIsSending(false);

    }

  }


  // ============================================================
  // TRANSLATE MESSAGE
  // ============================================================

  async function translateMessage(
    message
  ) {

    if (
      !message?.id ||
      !message?.text ||
      !activeLanguage
    ) {

      return;

    }

    const messageId =
      message.id;

    if (
      translatingMessages[
        messageId
      ]
    ) {

      return;

    }

    const existingTranslation =
      messageTranslations[
        messageId
      ]?.[
        activeLanguage
      ];

    const displayedTranslation =
      translatedMessages[
        messageId
      ];


    if (
      typeof existingTranslation ===
        "string" &&
      existingTranslation.trim()
    ) {

      setTranslatedMessages(
        (previous) => ({
          ...previous,
          [messageId]:
            !displayedTranslation,
        })
      );

      return;

    }


    setTranslatingMessages(
      (previous) => ({
        ...previous,
        [messageId]: true,
      })
    );

    try {

      const result =
        await translateText({
          sourceId: messageId,
          sourceType:
            "message",
          text: message.text,
          targetLanguage:
            activeLanguage,
        });

      if (
        !result?.translatedText ||
        typeof result.translatedText !==
          "string"
      ) {

        throw new Error(
          "Translation service returned no translated text."
        );

      }

      const translatedText =
        result.translatedText.trim();

      if (!translatedText) {

        throw new Error(
          "Translation service returned empty text."
        );

      }


      try {

        await saveTranslation({
          sourceId:
            messageId,

          sourceType:
            "message",

          originalLanguage:
            result.originalLanguage ||
            message.originalLanguage ||
            "",

          targetLanguage:
            activeLanguage,

          translatedText,

          confidence:
            result.confidence || 0,
        });

      } catch (
        cacheSaveError
      ) {

        console.error(
          "Inclura Message Translation Cache Save Error:",
          cacheSaveError
        );

      }


      const updatedTranslations = {
        ...(messageTranslations[
          messageId
        ] || {}),
        [activeLanguage]:
          translatedText,
      };


      try {

        await updateDoc(
          doc(
            db,
            "chats",
            selectedChat.id,
            "messages",
            messageId
          ),
          {
            translatedText:
              updatedTranslations,
          }
        );

      } catch (
        messageUpdateError
      ) {

        console.error(
          "Inclura Message Translation Persistence Error:",
          messageUpdateError
        );

      }


      setMessageTranslations(
        (previous) => ({
          ...previous,
          [messageId]:
            updatedTranslations,
        })
      );


      setTranslatedMessages(
        (previous) => ({
          ...previous,
          [messageId]: true,
        })
      );

    } catch (error) {

      console.error(
        "Inclura Message Translation Error:",
        error
      );

      showChatError(
        error?.message ||
          t(
            "messageTranslationError",
            {
              defaultValue:
                "Unable to translate message.",
            }
          )
      );

    } finally {

      setTranslatingMessages(
        (previous) => {

          const next = {
            ...previous,
          };

          delete next[
            messageId
          ];

          return next;

        }
      );

    }

  }


  // ============================================================
  // INSERT EMOJI
  // ============================================================

  function insertEmoji(
    emoji
  ) {

    setText(
      (currentText) =>
        `${currentText}${emoji}`
    );

    setShowEmojiPicker(
      false
    );

  }


  // ============================================================
  // SHOW ACCESSIBLE CHAT ERROR
  // ============================================================

  function showChatError(
    message
  ) {

    errorCounterRef.current +=
      1;

    setChatError({
      id:
        errorCounterRef.current,
      message,
    });

  }


  // ============================================================
  // OPEN IMAGE PICKER
  // ============================================================

  function openImagePicker() {

    setShowAttachmentMenu(
      false
    );

    imageInputRef.current?.click();

  }


  // ============================================================
  // OPEN VIDEO PICKER
  // ============================================================

  function openVideoPicker() {

    setShowAttachmentMenu(
      false
    );

    videoInputRef.current?.click();

  }


  // ============================================================
  // OPEN DOCUMENT PICKER
  // ============================================================

  function openDocumentPicker() {

    setShowAttachmentMenu(
      false
    );

    documentInputRef.current?.click();

  }


  // ============================================================
  // IMAGE UPLOAD
  // ============================================================

  async function handleImageUpload(
    event
  ) {

    if (
      !selectedChat ||
      !auth.currentUser
    ) {

      return;

    }

    const file =
      event.target.files?.[0];

    if (!file) {

      return;

    }


    setIsUploadingImage(
      true
    );

    try {

      const storageRef =
        ref(
          storage,
          `chatImages/${auth.currentUser.uid}/${Date.now()}-${file.name}`
        );


      await uploadBytes(
        storageRef,
        file
      );


      const imageUrl =
        await getDownloadURL(
          storageRef
        );


      const contentFingerprint =
        await getAttachmentContentFingerprint(
          file
        );

      const sendIdentity =
        buildMessageSendIdentity({
          chatId:
            selectedChat.id,
          messageType:
            "image",
          fileName:
            file.name,
          fileType:
            file.type,
          fileSize:
            file.size,
          lastModified:
            file.lastModified,
          contentFingerprint,
        });

      const messageRef =
        getPendingMessageRef(
          sendIdentity
        );

      await sendChatMessageTransaction(
        selectedChat.id,
        messageRef,
        {
          imageUrl,

          fileName:
            file.name,

          fileType:
            file.type,

          fileSize:
            file.size,

          messageType:
            "image",
        }
      );


      await updateConversationPreview(
        selectedChat.id,
        "🖼️ Image"
      );

      clearPendingMessageRef(
        messageRef
      );

      event.target.value = "";

    } catch (error) {

      console.error(
        "Image upload error:",
        error
      );

      showChatError(
        error?.message ||
          t(
            "imageUploadError",
            {
              defaultValue:
                "Unable to upload image.",
            }
          )
      );

    } finally {

      setIsUploadingImage(
        false
      );

    }

  }


  // ============================================================
  // VIDEO UPLOAD
  // ============================================================

  async function handleVideoUpload(
    event
  ) {

    if (
      !selectedChat ||
      !auth.currentUser
    ) {

      return;

    }

    const file =
      event.target.files?.[0];

    if (!file) {

      return;

    }


    setIsUploadingAttachment(
      true
    );

    try {

      const storageRef =
        ref(
          storage,
          `chatVideos/${auth.currentUser.uid}/${Date.now()}-${file.name}`
        );


      await uploadBytes(
        storageRef,
        file
      );


      const videoUrl =
        await getDownloadURL(
          storageRef
        );


      const contentFingerprint =
        await getAttachmentContentFingerprint(
          file
        );

      const sendIdentity =
        buildMessageSendIdentity({
          chatId:
            selectedChat.id,
          messageType:
            "video",
          fileName:
            file.name,
          fileType:
            file.type,
          fileSize:
            file.size,
          lastModified:
            file.lastModified,
          contentFingerprint,
        });

      const messageRef =
        getPendingMessageRef(
          sendIdentity
        );

      await sendChatMessageTransaction(
        selectedChat.id,
        messageRef,
        {
          videoUrl,

          fileName:
            file.name,

          fileType:
            file.type,

          fileSize:
            file.size,

          messageType:
            "video",
        }
      );

      await updateConversationPreview(
        selectedChat.id,
        "🎥 Video"
      );

      clearPendingMessageRef(
        messageRef
      );


      event.target.value = "";

    } catch (error) {

      console.error(
        "Video upload error:",
        error
      );

      showChatError(
        error?.message ||
          t(
            "videoUploadError",
            {
              defaultValue:
                "Unable to upload video.",
            }
          )
      );

    } finally {

      setIsUploadingAttachment(
        false
      );

    }

  }


  // ============================================================
  // DOCUMENT / FILE UPLOAD
  // ============================================================

  async function handleDocumentUpload(
    event
  ) {

    if (
      !selectedChat ||
      !auth.currentUser
    ) {

      return;

    }

    const file =
      event.target.files?.[0];

    if (!file) {

      return;

    }


    const maximumFileSize =
      50 * 1024 * 1024;


    if (
      file.size >
      maximumFileSize
    ) {

      showChatError(
        t(
          "fileTooLarge",
          {
            defaultValue:
              "This file is larger than the 50 MB messaging limit.",
          }
        )
      );

      event.target.value = "";

      return;

    }


    setIsUploadingAttachment(
      true
    );

    try {

      const storageRef =
        ref(
          storage,
          `chatFiles/${auth.currentUser.uid}/${Date.now()}-${file.name}`
        );


      await uploadBytes(
        storageRef,
        file
      );


      const fileUrl =
        await getDownloadURL(
          storageRef
        );


      const contentFingerprint =
        await getAttachmentContentFingerprint(
          file
        );

      const sendIdentity =
        buildMessageSendIdentity({
          chatId:
            selectedChat.id,
          messageType:
            "file",
          fileName:
            file.name,
          fileType:
            file.type || "",
          fileSize:
            file.size,
          lastModified:
            file.lastModified,
          contentFingerprint,
        });

      const messageRef =
        getPendingMessageRef(
          sendIdentity
        );

      await sendChatMessageTransaction(
        selectedChat.id,
        messageRef,
        {
          fileUrl,

          fileName:
            file.name,

          fileType:
            file.type ||
            "application/octet-stream",

          fileSize:
            file.size,

          messageType:
            "file",
        }
      );

      await updateConversationPreview(
        selectedChat.id,
        "📄 File"
      );

      clearPendingMessageRef(
        messageRef
      );


      event.target.value = "";

    } catch (error) {

      console.error(
        "Document upload error:",
        error
      );

      showChatError(
        error?.message ||
          t(
            "fileUploadError",
            {
              defaultValue:
                "Unable to upload file.",
            }
          )
      );

    } finally {

      setIsUploadingAttachment(
        false
      );

    }

  }


  // ============================================================
  // START VOICE RECORDING
  // ============================================================

  async function startRecording() {

    if (
      !selectedChat ||
      !auth.currentUser ||
      recording
    ) {

      return;

    }


    if (
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {

      showChatError(
        t(
          "audioRecordingUnsupported"
        )
      );

      return;

    }


    if (
      typeof MediaRecorder ===
        "undefined"
    ) {

      showChatError(
        t(
          "audioRecordingUnsupported"
        )
      );

      return;

    }


    try {

      const stream =
        await navigator.mediaDevices.getUserMedia(
          {
            audio: true,
          }
        );


      mediaStreamRef.current =
        stream;


      /*
       * Capture the chat and user at the
       * exact moment recording begins.
       */
      const recordingChatId =
        selectedChat.id;

      const recordingUserId =
        auth.currentUser.uid;


      recordingContextRef.current = {
        chatId:
          recordingChatId,

        userId:
          recordingUserId,

        startedAt:
          Date.now(),
      };


      const recorder =
        new MediaRecorder(
          stream
        );


      const chunks = [];


      recorder.ondataavailable =
        (event) => {

          if (
            event.data.size > 0
          ) {

            chunks.push(
              event.data
            );

          }

        };


      recorder.onstop =
        async () => {

          const recordingContext =
            recordingContextRef.current;

          try {

            if (
              !recordingContext?.chatId ||
              !recordingContext?.userId
            ) {

              throw new Error(
                t(
                  "voiceRecordingContextMissing",
                  {
                    defaultValue:
                      "The voice recording session could not be completed.",
                  }
                )
              );

            }


            const audioBlob =
              new Blob(
                chunks,
                {
                  type:
                    recorder.mimeType ||
                    "audio/webm",
                }
              );


            if (
              audioBlob.size <= 0
            ) {

              throw new Error(
                t(
                  "voiceRecordingEmpty",
                  {
                    defaultValue:
                      "The voice recording was empty.",
                  }
                )
              );

            }


            const storageRef =
              ref(
                storage,
                `voiceNotes/${recordingContext.userId}/${Date.now()}.webm`
              );


            await uploadBytes(
              storageRef,
              audioBlob
            );


            const audioUrl =
              await getDownloadURL(
                storageRef
              );


            const contentFingerprint =
              await getAttachmentContentFingerprint(
                audioBlob
              );

            const sendIdentity =
              buildMessageSendIdentity({
                chatId:
                  recordingContext.chatId,
                messageType:
                  "audio",
                fileName:
                  "Voice message",
                fileType:
                  audioBlob.type,
                fileSize:
                  audioBlob.size,
                lastModified:
                  recordingContext.startedAt,
                contentFingerprint,
              });

            const messageRef =
              getPendingMessageRef(
                sendIdentity
              );

            await sendChatMessageTransaction(
              recordingContext.chatId,
              messageRef,
              {
                senderId:
                  recordingContext.userId,

                audioUrl,

                fileName:
                  "Voice message",

                fileType:
                  audioBlob.type,

                fileSize:
                  audioBlob.size,

                messageType:
                  "audio",
              }
            );

            await updateConversationPreview(
              recordingContext.chatId,
              "🎤 Voice message"
            );

            clearPendingMessageRef(
              messageRef
            );

          } catch (error) {

            console.error(
              "Voice upload error:",
              error
            );

            showChatError(
              error?.message ||
                t(
                  "voiceMessageError"
                )
            );

          } finally {

            if (
              mediaStreamRef.current
            ) {

              mediaStreamRef.current
                .getTracks()
                .forEach(
                  (track) =>
                    track.stop()
                );

              mediaStreamRef.current =
                null;

            }

            recordingContextRef.current =
              null;

          }

        };


      recorder.onerror =
        (error) => {

          console.error(
            "Media recorder error:",
            error
          );

        };


      mediaRecorderRef.current =
        recorder;


      recorder.start();

      setRecording(
        true
      );

    } catch (error) {

      console.error(
        "Recording error:",
        error
      );

      if (
        mediaStreamRef.current
      ) {

        mediaStreamRef.current
          .getTracks()
          .forEach(
            (track) =>
              track.stop()
          );

        mediaStreamRef.current =
          null;

      }

      recordingContextRef.current =
        null;

      showChatError(
        error?.message ||
          t(
            "microphonePermissionRequired"
          )
      );

    }

  }


  // ============================================================
  // STOP VOICE RECORDING
  // ============================================================

  function stopRecording() {

    const recorder =
      mediaRecorderRef.current;


    if (
      recorder &&
      recorder.state !==
        "inactive"
    ) {

      recorder.stop();

    }


    mediaRecorderRef.current =
      null;

    setRecording(
      false
    );

  }


  // ============================================================
  // SPEECH-TO-TEXT LANGUAGE MAPPING
  // ============================================================

  function getSpeechRecognitionLanguage() {

    const languageMap = {

      en: "en-US",

      yo: "yo-NG",

      ig: "ig-NG",

      ha: "ha-NG",

      fr: "fr-FR",

      es: "es-ES",

      pt: "pt-PT",

      sw: "sw-KE",

      ar: "ar-SA",

      zh: "zh-CN",

    };


    return (
      languageMap[
        activeLanguage
      ] ||
      "en-US"
    );

  }


  // ============================================================
  // SPEECH-TO-TEXT
  // ============================================================

  function startSpeechToText() {

    if (
      !speechSupported
    ) {

      showChatError(
        t(
          "speechRecognitionUnsupported"
        )
      );

      return;

    }


    if (
      typeof window ===
        "undefined"
    ) {

      return;

    }


    const SpeechRecognition =
      window.SpeechRecognition ||
      window.webkitSpeechRecognition;


    if (!SpeechRecognition) {

      return;

    }


    if (
      recognitionRef.current
    ) {

      try {

        recognitionRef.current.stop();

      } catch (error) {

        console.warn(
          "Existing speech recognition could not be stopped:",
          error
        );

      }

    }


    const recognition =
      new SpeechRecognition();


    recognition.lang =
      getSpeechRecognitionLanguage();


    recognition.interimResults =
      false;


    recognition.continuous =
      false;


    recognition.onresult =
      (event) => {

        const transcript =
          event
            .results?.[0]?.[0]
            ?.transcript || "";


        setText(
          (currentText) =>
            currentText
              ? `${currentText} ${transcript}`
              : transcript
        );

      };


    recognition.onerror =
      (error) => {

        console.error(
          "Speech recognition error:",
          error
        );

      };


    recognition.onend =
      () => {

        recognitionRef.current =
          null;

      };


    recognitionRef.current =
      recognition;


    try {

      recognition.start();

    } catch (error) {

      console.error(
        "Unable to start speech recognition:",
        error
      );

      recognitionRef.current =
        null;

    }

  }


  // ============================================================
  // TEXT-TO-SPEECH
  // ============================================================

  function speakText(value) {

    if (
      !value ||
      typeof window ===
        "undefined" ||
      !window.speechSynthesis
    ) {

      return;

    }


    window.speechSynthesis.cancel();


    const utterance =
      new SpeechSynthesisUtterance(
        value
      );


    utterance.lang =
      getSpeechRecognitionLanguage();


    utterance.onstart =
      () => {

        setSpeaking(true);

      };


    utterance.onend =
      () => {

        setSpeaking(false);

      };


    utterance.onerror =
      () => {

        setSpeaking(false);

      };


    window.speechSynthesis.speak(
      utterance
    );

  }


  // ============================================================
  // STOP TEXT-TO-SPEECH
  // ============================================================

  function stopSpeaking() {

    if (
      typeof window !==
        "undefined" &&
      window.speechSynthesis
    ) {

      window.speechSynthesis.cancel();

    }

    setSpeaking(false);

  }


  // ============================================================
  // HANDLE ENTER KEY
  // ============================================================

  function handleInputKeyDown(
    event
  ) {

    if (
      event.key === "Enter" &&
      !event.shiftKey
    ) {

      event.preventDefault();

      sendMessage();

    }

  }


  // ============================================================
  // FORMAT FILE SIZE
  // ============================================================

  function formatFileSize(
    bytes
  ) {

    if (
      !bytes ||
      bytes <= 0
    ) {

      return "";

    }


    const units = [
      "B",
      "KB",
      "MB",
      "GB",
    ];


    const index =
      Math.min(
        Math.floor(
          Math.log(bytes) /
            Math.log(1024)
        ),
        units.length - 1
      );


    const value =
      bytes /
      Math.pow(
        1024,
        index
      );


    return `${value.toFixed(
      index === 0
        ? 0
        : 1
    )} ${units[index]}`;

  }


  // ============================================================
  // NO CHAT SELECTED
  // ============================================================

  if (!selectedChat) {

    return (
      <div
        role="status"
        aria-live="polite"
        style={{
          flex: 1,
          display: "flex",
          justifyContent:
            "center",
          alignItems:
            "center",
          color: "#94a3b8",
          padding: "24px",
          textAlign: "center",
        }}
      >
        {t(
          "selectConversation"
        )}
      </div>
    );

  }


  const currentUserId =
    auth.currentUser?.uid;


  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection:
          "column",
        minWidth: 0,
        minHeight: 0,
        position: "relative",
        fontSize: `${fontScale}rem`,
        background: highContrast ? "#000000" : "transparent",
        color: "#ffffff",
      }}
    >

      {/* ======================================================
          CONVERSATION HEADER
          ====================================================== */}

      <header
        aria-label={t(
          "conversationHeader"
        )}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          padding: "12px 16px",
          borderBottom: "1px solid #1e293b",
          flexShrink: 0,
        }}
      >

        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label={t("messages.backToConversations", { defaultValue: "Back to conversations" })}
            style={{ border: "1px solid #334155", borderRadius: "10px", padding: "10px 14px", minWidth: "44px", minHeight: "44px", boxSizing: "border-box", background: "#1e293b", color: "#ffffff", cursor: "pointer", fontWeight: 700, flexShrink: 0 }}
          >
            ← <span>{t("messages.back", { defaultValue: "Back" })}</span>
          </button>
        )}

        <div style={{ minWidth: 0 }}>
        <strong>
          {selectedChat.name ||
            selectedChat.participantNames?.[
              selectedChat.participants?.find(
                (userId) =>
                  userId !==
                  currentUserId
              )
            ] ||
            t("conversation")}
        </strong>

        <p
          aria-live="polite"
          style={{
            color: "#94a3b8",
            fontSize: "13px",
            margin:
              "6px 0 0",
          }}
        >
          {selectedChat.typing &&
          selectedChat.typingUser !==
            currentUserId
            ? t(
                "someoneIsTyping"
              )
            : ""}
        </p>
        </div>

      </header>


      {/* ======================================================
          MESSAGE LIST
          ====================================================== */}

      <main
        aria-label={t(
          "messages"
        )}
        aria-live="polite"
        aria-relevant="additions"
        style={{
          flex: 1,
          padding: "20px",
          overflowY: "auto",
          minHeight: 0,
          background: highContrast ? "#000000" : "transparent",
          color: "#ffffff",
        }}
      >

        {messages.length === 0 ? (

          <div
            role="status"
            style={{
              color: "#94a3b8",
              textAlign:
                "center",
              padding: "30px",
            }}
          >
            {t(
              "noMessagesYet"
            )}
          </div>

        ) : (

          messages.map(
            (msg) => {

              const isOwnMessage =
                msg.senderId ===
                currentUserId;

              const isTranslating =
                Boolean(
                  translatingMessages[
                    msg.id
                  ]
                );

              const translations =
                messageTranslations[
                  msg.id
                ] ||
                msg.translatedText ||
                {};

              const savedTranslation =
                translations[
                  activeLanguage
                ];

              const isShowingTranslation =
                Boolean(
                  translatedMessages[
                    msg.id
                  ]
                );

              const displayedText =
                isShowingTranslation &&
                typeof savedTranslation ===
                  "string" &&
                savedTranslation.trim()
                  ? savedTranslation
                  : msg.text;


              return (
                <article
                  key={msg.id}
                  aria-label={
                    isOwnMessage
                      ? t(
                          "yourMessage"
                        )
                      : t(
                          "receivedMessage"
                        )
                  }
                  style={{
                    display: "flex",
                    justifyContent:
                      isOwnMessage
                        ? "flex-end"
                        : "flex-start",
                    marginBottom:
                      "12px",
                  }}
                >

                  <div
                    style={{
                      background: highContrast
                        ? "#000000"
                        : isOwnMessage
                          ? "#38bdf8"
                          : "#1e293b",
                      color: highContrast ? "#ffffff" : "white",
                      border: highContrast
                        ? "1px solid #ffffff"
                        : "none",
                      padding: "12px",
                      borderRadius:
                        "16px",
                      maxWidth:
                        "80%",
                      minWidth:
                        "80px",
                      overflow:
                        "hidden",
                    }}
                  >

                    {/* TEXT MESSAGE */}

                    {msg.text && (

                      <div
                        style={{
                          whiteSpace:
                            "pre-wrap",
                          wordBreak:
                            "break-word",
                        }}
                      >
                        {displayedText}
                      </div>

                    )}


                    {/* IMAGE MESSAGE */}

                    {msg.imageUrl && (

                      <img
                        src={
                          msg.imageUrl
                        }
                        alt={
                          msg.fileName ||
                          t(
                            "sharedImage"
                          )
                        }
                        style={{
                          display:
                            "block",
                          width:
                            "220px",
                          maxWidth:
                            "100%",
                          borderRadius:
                            "12px",
                          marginTop:
                            "8px",
                        }}
                      />

                    )}


                    {/* VIDEO MESSAGE */}

                    {msg.videoUrl && (

                      <video
                        controls
                        preload="metadata"
                        aria-label={
                          msg.fileName ||
                          t(
                            "sharedVideo"
                          )
                        }
                        style={{
                          display:
                            "block",
                          width:
                            "360px",
                          maxWidth:
                            "100%",
                          borderRadius:
                            "12px",
                          marginTop:
                            "8px",
                        }}
                      >

                        <source
                          src={
                            msg.videoUrl
                          }
                          type={
                            msg.fileType ||
                            "video/mp4"
                          }
                        />

                        {t(
                          "videoPlaybackUnsupported"
                        )}

                      </video>

                    )}


                    {/* DOCUMENT / FILE MESSAGE */}

                    {msg.fileUrl && (

                      <a
                        href={
                          msg.fileUrl
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={
                          msg.fileName
                            ? t(
                                "openFile",
                                {
                                  fileName:
                                    msg.fileName,
                                }
                              )
                            : t(
                                "sharedFile"
                              )
                        }
                        style={{
                          display:
                            "flex",
                          alignItems:
                            "center",
                          gap:
                            "12px",
                          marginTop:
                            "8px",
                          padding:
                            "12px",
                          borderRadius:
                            "12px",
                          background:
                            "rgba(15, 23, 42, 0.45)",
                          color:
                            "white",
                          textDecoration:
                            "none",
                          wordBreak:
                            "break-word",
                        }}
                      >

                        <span
                          aria-hidden="true"
                          style={{
                            fontSize:
                              "28px",
                            flexShrink:
                              0,
                          }}
                        >
                          📄
                        </span>

                        <span
                          style={{
                            minWidth:
                              0,
                          }}
                        >

                          <strong
                            style={{
                              display:
                                "block",
                            }}
                          >
                            {
                              msg.fileName ||
                              t(
                                "sharedFile"
                              )
                            }
                          </strong>

                          {msg.fileSize && (
                            <small
                              style={{
                                display:
                                  "block",
                                marginTop:
                                  "3px",
                                opacity:
                                  0.7,
                              }}
                            >
                              {
                                formatFileSize(
                                  msg.fileSize
                                )
                              }
                            </small>
                          )}

                        </span>

                      </a>

                    )}


                    {/* AUDIO MESSAGE */}

                    {msg.audioUrl && (

                      <audio
                        controls
                        preload="metadata"
                        aria-label={t(
                          "voiceMessage"
                        )}
                        style={{
                          marginTop:
                            "8px",
                          width:
                            "100%",
                        }}
                      >

                        <source
                          src={
                            msg.audioUrl
                          }
                          type={
                            msg.fileType ||
                            "audio/webm"
                          }
                        />

                      </audio>

                    )}


                    {/* MESSAGE TRANSLATION */}

                    {msg.text && (

                      <div
                        style={{
                          marginTop:
                            "6px",
                          display:
                            "flex",
                          gap:
                            "8px",
                          flexWrap:
                            "wrap",
                          alignItems:
                            "center",
                        }}
                      >

                        <button
                          type="button"
                          aria-label={
                            isTranslating
                              ? t(
                                  "translating"
                                )
                              : isShowingTranslation
                              ? t(
                                  "showOriginal"
                                )
                              : t(
                                  "translateMessage"
                                )
                          }
                          title={
                            isTranslating
                              ? t(
                                  "translating"
                                )
                              : isShowingTranslation
                              ? t(
                                  "showOriginal"
                                )
                              : t(
                                  "translateMessage"
                                )
                          }
                          disabled={
                            isTranslating
                          }
                          style={{
                            background:
                              "transparent",
                            border:
                              "none",
                            color:
                              isOwnMessage
                                ? "#e0f2fe"
                                : "#93c5fd",
                            cursor:
                              isTranslating
                                ? "wait"
                                : "pointer",
                            padding:
                              "2px 0",
                            fontSize:
                              "12px",
                          }}
                          onClick={() =>
                            translateMessage(
                              msg
                            )
                          }
                        >
                          {isTranslating
                            ? `🌍 ${t(
                                "translating"
                              )}`
                            : isShowingTranslation
                            ? `🌍 ${t(
                                "showOriginal"
                              )}`
                            : `🌍 ${t(
                                "translateMessage"
                              )}`}
                        </button>

                        {isShowingTranslation &&
                          savedTranslation && (

                            <span
                              aria-live="polite"
                              style={{
                                fontSize:
                                  "11px",
                                opacity:
                                  0.7,
                              }}
                            >
                              {t(
                                "translated"
                              )}{" "}
                              {activeLanguage}
                            </span>

                          )}

                      </div>

                    )}


                    {/* MESSAGE STATUS */}

                    {isOwnMessage && (

                      <div
                        aria-label={
                          (
                            msg.status === "read" ||
                            (
                              typeof msg.recipientSeq === "number" &&
                              Number(
                                selectedChat?.readSeq?.[
                                  selectedChat?.participants?.find(
                                    (participantId) =>
                                      participantId !==
                                      auth.currentUser?.uid
                                  )
                                ]
                              ) >=
                                msg.recipientSeq
                            ) ||
                            (
                              Array.isArray(
                                msg.readBy
                              ) &&
                              msg.readBy.includes(
                                selectedChat?.participants?.find(
                                  (participantId) =>
                                    participantId !==
                                    auth.currentUser?.uid
                                )
                              )
                            )
                          )
                            ? t(
                                "messageRead"
                              )
                            : t(
                                "messageSent"
                              )
                        }
                        style={{
                          fontSize:
                            "11px",
                          color:
                            "#cbd5e1",
                          marginTop:
                            "4px",
                        }}
                      >

                        {
                          (
                            msg.status === "read" ||
                            (
                              typeof msg.recipientSeq === "number" &&
                              Number(
                                selectedChat?.readSeq?.[
                                  selectedChat?.participants?.find(
                                    (participantId) =>
                                      participantId !==
                                      auth.currentUser?.uid
                                  )
                                ]
                              ) >=
                                msg.recipientSeq
                            ) ||
                            (
                              Array.isArray(
                                msg.readBy
                              ) &&
                              msg.readBy.includes(
                                selectedChat?.participants?.find(
                                  (participantId) =>
                                    participantId !==
                                    auth.currentUser?.uid
                                )
                              )
                            )
                          )
                            ? `✓✓ ${t(
                                "read"
                              )}`
                            : `✓ ${t(
                                "sent"
                              )}`
                        }

                      </div>

                    )}

                  </div>

                </article>
              );

            }
          )

        )}

        <div
          ref={messagesEndRef}
          aria-hidden="true"
        />

      </main>


      {/* ========================================================
          EMOJI PICKER
          ======================================================== */}

      {showEmojiPicker && (

        <div
          ref={emojiPickerRef}
          role="dialog"
          aria-label={t(
            "emojiPicker"
          )}
          style={{
            position:
              "absolute",
            left:
              "16px",
            bottom:
              "145px",
            width:
              "min(340px, calc(100% - 32px))",
            maxHeight:
              "280px",
            overflowY:
              "auto",
            background:
              "#0f172a",
            border:
              "1px solid #334155",
            borderRadius:
              "16px",
            padding:
              "12px",
            boxSizing:
              "border-box",
            zIndex:
              50,
            boxShadow:
              "0 20px 50px rgba(0,0,0,0.45)",
          }}
        >

          <div
            style={{
              display:
                "grid",
              gridTemplateColumns:
                "repeat(auto-fill, minmax(44px, 1fr))",
              gap:
                "4px",
            }}
          >

            {emojis.map(
              (emoji) => (

                <button
                  key={
                    emoji
                  }
                  type="button"
                  onClick={() =>
                    insertEmoji(
                      emoji
                    )
                  }
                  aria-label={
                    t(
                      "insertEmoji",
                      {
                        emoji,
                        defaultValue:
                          `Insert ${emoji}`,
                      }
                    )
                  }
                  style={{
                    border:
                      "none",
                    background:
                      "transparent",
                    borderRadius:
                      "8px",
                    minWidth:
                      "44px",
                    minHeight:
                      "44px",
                    padding:
                      "0",
                    cursor:
                      "pointer",
                    fontSize:
                      "21px",
                    display:
                      "flex",
                    alignItems:
                      "center",
                    justifyContent:
                      "center",
                    boxSizing:
                      "border-box",
                  }}
                >
                  {emoji}
                </button>

              )
            )}

          </div>

        </div>

      )}


      {/* ========================================================
          ATTACHMENT MENU
          ======================================================== */}

      {showAttachmentMenu && (

        <div
          ref={attachmentMenuRef}
          role="menu"
          aria-label={t(
            "attachmentOptions"
          )}
          style={{
            position:
              "absolute",
            left:
              "16px",
            bottom:
              "82px",
            width:
              "230px",
            background:
              "#0f172a",
            border:
              "1px solid #334155",
            borderRadius:
              "16px",
            padding:
              "8px",
            zIndex:
              60,
            boxShadow:
              "0 20px 50px rgba(0,0,0,0.45)",
          }}
        >

          <button
            type="button"
            role="menuitem"
            onClick={
              openImagePicker
            }
            disabled={
              isUploadingImage ||
              isUploadingAttachment
            }
            style={{
              width:
                "100%",
              border:
                "none",
              background:
                "transparent",
              color:
                "white",
              padding:
                "14px 12px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              borderRadius:
                "10px",
              textAlign:
                "left",
              cursor:
                "pointer",
              fontSize:
                "14px",
            }}
          >
            🖼️{" "}
            {t(
              "image"
            )}
          </button>


          <button
            type="button"
            role="menuitem"
            onClick={
              openVideoPicker
            }
            disabled={
              isUploadingAttachment
            }
            style={{
              width:
                "100%",
              border:
                "none",
              background:
                "transparent",
              color:
                "white",
              padding:
                "14px 12px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              borderRadius:
                "10px",
              textAlign:
                "left",
              cursor:
                "pointer",
              fontSize:
                "14px",
            }}
          >
            🎥{" "}
            {t(
              "video"
            )}
          </button>


          <button
            type="button"
            role="menuitem"
            onClick={
              openDocumentPicker
            }
            disabled={
              isUploadingAttachment
            }
            style={{
              width:
                "100%",
              border:
                "none",
              background:
                "transparent",
              color:
                "white",
              padding:
                "14px 12px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              borderRadius:
                "10px",
              textAlign:
                "left",
              cursor:
                "pointer",
              fontSize:
                "14px",
            }}
          >
            📄{" "}
            {t(
              "documentFile"
            )}
          </button>

        </div>

      )}


      {/* ========================================================
          MESSAGE COMPOSER
          ======================================================== */}

      <section
        aria-label={t(
          "messageComposer"
        )}
        style={{
          padding:
            "16px",
          borderTop:
            "1px solid #1e293b",
          flexShrink:
            0,
          position:
            "relative",
        }}
      >

        <textarea
          value={
            text
          }
          onChange={
            handleInputChange
          }
          onKeyDown={
            handleInputKeyDown
          }
          onBlur={() =>
            updateTypingStatus(
              false
            )
          }
          placeholder={t(
            "typeMessage"
          )}
          aria-label={t(
            "typeMessage"
          )}
          rows={3}
          disabled={
            isSending
          }
          style={{
            width:
              "100%",
            padding:
              "12px",
            borderRadius:
              "12px",
            border:
              "1px solid #374151",
            background:
              "#111827",
            color:
              "#fff",
            boxSizing:
              "border-box",
            resize:
              "vertical",
            marginBottom:
              "10px",
          }}
        />


        {/* ======================================================
            HIDDEN FILE INPUTS
            ====================================================== */}

        <input
          ref={
            imageInputRef
          }
          id="chat-image-upload"
          type="file"
          accept="image/*"
          onChange={
            handleImageUpload
          }
          disabled={
            isUploadingImage ||
            isUploadingAttachment
          }
          aria-label={t(
            "shareImage"
          )}
          style={{
            display:
              "none",
          }}
        />


        <input
          ref={
            videoInputRef
          }
          id="chat-video-upload"
          type="file"
          accept="video/*"
          onChange={
            handleVideoUpload
          }
          disabled={
            isUploadingAttachment
          }
          aria-label={t(
            "shareVideo"
          )}
          style={{
            display:
              "none",
          }}
        />


        <input
          ref={
            documentInputRef
          }
          id="chat-document-upload"
          type="file"
          accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,application/pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
          onChange={
            handleDocumentUpload
          }
          disabled={
            isUploadingAttachment
          }
          aria-label={t(
            "shareDocumentOrFile"
          )}
          style={{
            display:
              "none",
          }}
        />


        {/* ======================================================
            UPLOAD STATUS
            ====================================================== */}

        {(isUploadingImage ||
          isUploadingAttachment) && (

          <div
            role="status"
            aria-live="polite"
            style={{
              marginBottom:
                "10px",
              padding:
                "9px 12px",
              borderRadius:
                "10px",
              background:
                "#172554",
              color:
                "#bfdbfe",
              fontSize:
                "13px",
            }}
          >
            {isUploadingImage
              ? t(
                  "uploadingImage"
                )
              : t(
                  "uploadingAttachment"
                )}
          </div>

        )}


        {/* ======================================================
            ACCESSIBLE ERROR FEEDBACK
            ====================================================== */}

        {chatError && (

          <div
            key={chatError.id}
            role="alert"
            aria-live="assertive"
            aria-atomic="true"
            style={{
              marginBottom:
                "10px",
              padding:
                "9px 12px",
              borderRadius:
                "10px",
              background:
                "#7f1d1d",
              color:
                "#fecaca",
              fontSize:
                "13px",
              fontWeight:
                "600",
            }}
          >
            {chatError.message}
          </div>

        )}


        {/* ======================================================
            MESSAGE TOOLS
            ====================================================== */}

        <div
          role="toolbar"
          aria-label={t(
            "messageTools"
          )}
          style={{
            display:
              "flex",
            gap:
              "8px",
            flexWrap:
              "wrap",
            alignItems:
              "center",
          }}
        >

          {/* EMOJI */}

          <button
            ref={emojiButtonRef}
            type="button"
            onClick={() => {

              setShowEmojiPicker(
                (previous) =>
                  !previous
              );

              setShowAttachmentMenu(
                false
              );

            }}
            aria-expanded={
              showEmojiPicker
            }
            aria-label={t(
              "openEmojiPicker"
            )}
            title={t(
              "emoji"
            )}
            disabled={
              isSending
            }
            style={{
              border:
                "1px solid #334155",
              background:
                showEmojiPicker
                  ? "#1e3a5f"
                  : "#111827",
              color:
                "white",
              borderRadius:
                "10px",
              padding:
                "12px 14px",
              minWidth:
                "44px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              cursor:
                "pointer",
              fontSize:
                "18px",
            }}
          >
            😊
          </button>


          {/* ATTACHMENT SOURCE */}

          <button
            ref={attachmentButtonRef}
            type="button"
            onClick={() => {

              setShowAttachmentMenu(
                (previous) =>
                  !previous
              );

              setShowEmojiPicker(
                false
              );

            }}
            aria-expanded={
              showAttachmentMenu
            }
            aria-haspopup="menu"
            aria-label={t(
              "openAttachmentOptions"
            )}
            title={t(
              "attachFile"
            )}
            disabled={
              isUploadingImage ||
              isUploadingAttachment
            }
            style={{
              border:
                "1px solid #334155",
              background:
                showAttachmentMenu
                  ? "#1e3a5f"
                  : "#111827",
              color:
                "white",
              borderRadius:
                "10px",
              padding:
                "12px 14px",
              minWidth:
                "44px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              cursor:
                "pointer",
              fontSize:
                "18px",
            }}
          >
            📎
          </button>


          {/* VOICE RECORDING */}

          <button
            type="button"
            onClick={() =>
              recording
                ? stopRecording()
                : startRecording()
            }
            aria-pressed={
              recording
            }
            aria-label={
              recording
                ? t(
                    "stopVoiceRecording"
                  )
                : t(
                    "startVoiceRecording"
                  )
            }
            disabled={
              isSending ||
              isUploadingAttachment ||
              isUploadingImage
            }
            style={{
              border:
                "1px solid #334155",
              background:
                recording
                  ? "#7f1d1d"
                  : "#111827",
              color:
                "white",
              borderRadius:
                "10px",
              padding:
                "12px 14px",
              minWidth:
                "44px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              cursor:
                "pointer",
            }}
          >
            {recording
              ? `⏹ ${t(
                  "stop"
                )}`
              : `🎤 ${t(
                  "record"
                )}`}
          </button>


          {/* SPEECH TO TEXT */}

          <button
            type="button"
            onClick={
              startSpeechToText
            }
            disabled={
              !speechSupported ||
              isSending
            }
            aria-label={t(
              "speechToText"
            )}
            title={t(
              "speechToText"
            )}
            style={{
              border:
                "1px solid #334155",
              background:
                "#111827",
              color:
                "white",
              borderRadius:
                "10px",
              padding:
                "12px 14px",
              minWidth:
                "44px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              cursor:
                speechSupported
                  ? "pointer"
                  : "not-allowed",
            }}
          >
            🎙
          </button>


          {/* TEXT TO SPEECH */}

          <button
            type="button"
            onClick={() =>
              speaking
                ? stopSpeaking()
                : speakText(text)
            }
            disabled={
              !text.trim() ||
              isSending
            }
            aria-label={
              speaking
                ? t(
                    "stopReadingAloud"
                  )
                : t(
                    "readAloud"
                  )
            }
            title={
              speaking
                ? t(
                    "stopReadingAloud"
                  )
                : t(
                    "readAloud"
                  )
            }
            style={{
              border:
                "1px solid #334155",
              background:
                "#111827",
              color:
                "white",
              borderRadius:
                "10px",
              padding:
                "12px 14px",
              minWidth:
                "44px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              cursor:
                "pointer",
            }}
          >
            {speaking
              ? "⏹"
              : "🔊"}
          </button>


          {/* SEND */}

          <button
            type="button"
            onClick={
              sendMessage
            }
            disabled={
              !text.trim() ||
              isSending
            }
            aria-label={t(
              "send"
            )}
            style={{
              border:
                "none",
              background:
                "#38bdf8",
              color:
                "#020617",
              borderRadius:
                "10px",
              padding:
                "12px 18px",
              minWidth:
                "44px",
              minHeight:
                "44px",
              boxSizing:
                "border-box",
              cursor:
                text.trim() &&
                !isSending
                  ? "pointer"
                  : "not-allowed",
              fontWeight:
                "800",
              marginLeft:
                "auto",
            }}
          >
            {isSending
              ? t(
                  "sending"
                )
              : t(
                  "send"
                )}
          </button>

        </div>

      </section>

    </div>
  );

}


export default ChatWindow;
