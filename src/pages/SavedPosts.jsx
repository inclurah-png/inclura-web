import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  doc,
  getDoc,
  collection,
  getDocs,
  documentId,
  query,
  where,
} from "firebase/firestore";

import { db, auth } from "../firebase";

function SavedPosts() {
  const { t } = useTranslation();
  const [posts, setPosts] =
    useState([]);

  const [loading, setLoading] =
    useState(true);

  useEffect(() => {
    loadSavedPosts();
  }, []);

  async function loadSavedPosts() {
    try {
      const user =
        auth.currentUser;

      if (!user) {
        setLoading(false);
        return;
      }

      const userSnap =
        await getDoc(
          doc(db, "users", user.uid)
        );

      const savedPostIds = [
        ...new Set(
          (Array.isArray(userSnap.data()?.savedPosts)
            ? userSnap.data().savedPosts
            : []
          ).filter((postId) => typeof postId === "string" && postId.length > 0)
        ),
      ];

      // Fetch only saved documents. Firestore's "in" filter accepts at most
      // 30 document IDs per query, so split larger saved lists into safe batches.
      const postSnapshots = savedPostIds.length
        ? await Promise.all(
            Array.from(
              { length: Math.ceil(savedPostIds.length / 30) },
              (_, index) => {
                const batch = savedPostIds.slice(index * 30, (index + 1) * 30);
                return getDocs(
                  query(
                    collection(db, "posts"),
                    where(documentId(), "in", batch)
                  )
                );
              }
            )
          )
        : [];

      const postsById = new Map();
      postSnapshots.forEach((snapshot) => {
        snapshot.docs.forEach((postDoc) => {
          postsById.set(postDoc.id, {
            id: postDoc.id,
            ...postDoc.data(),
          });
        });
      });

      // Keep the member's saved-post order and skip posts that no longer exist.
      setPosts(savedPostIds.map((postId) => postsById.get(postId)).filter(Boolean));
    } catch (error) {
      alert(error.message);
    }

    setLoading(false);
  }

  function getBadge(post) {
    if (!post?.verified)
      return null;

    switch (
      post?.badgeType
    ) {
      case "creator":
        return "🎥";

      case "organization":
        return "🏢";

      case "ngo":
        return "🤝";

      case "hospital":
        return "🏥";

      case "university":
        return "🎓";

      case "government":
        return "🏛️";

      default:
        return "✅";
    }
  }

  function getPremium(post) {
    if (!post?.premium)
      return null;

    switch (
      post?.premiumTier
    ) {
      case "silver":
        return "🥈";

      case "gold":
        return "🥇";

      case "platinum":
        return "💎";

      case "enterprise":
        return "🏆";

      default:
        return "⭐";
    }
  }

  if (loading) {
    return (
      <div
        style={{
          background: "#020617",
          minHeight: "100vh",
          color: "white",
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        {t("loading")}
      </div>
    );
  }

  return (
    <div
      style={{
        background: "#020617",
        minHeight: "100vh",
        padding: "24px",
        color: "white",
      }}
    >
      <div
        style={{
          maxWidth: "720px",
          margin: "0 auto",
        }}
      >
        <h1
          style={{
            marginBottom: "24px",
          }}
        >
          🔖 {t("savedPosts")}
        </h1>

        {posts.length === 0 ? (
          <div
            style={{
              background: "#0f172a",
              padding: "24px",
              borderRadius: "20px",
              textAlign: "center",
              color: "#94a3b8",
            }}
          >
            {t("noResults")}
          </div>
        ) : (
          posts.map((post) => (
            <div
              key={post.id}
              style={{
                background: "#0f172a",
                padding: "24px",
                borderRadius: "20px",
                marginBottom: "20px",
              }}
            >
              {/* HEADER */}

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "14px",
                  marginBottom: "16px",
                }}
              >
                {post.profilePhoto ? (
                  <img
                    src={
                      post.profilePhoto
                    }
                    alt={t("profile")}
                    style={{
                      width: "56px",
                      height: "56px",
                      borderRadius:
                        "50%",
                      objectFit:
                        "cover",
                    }}
                  />
                ) : (
                  <div
                    style={{
                      width: "56px",
                      height: "56px",
                      borderRadius:
                        "50%",
                      background:
                        "#38bdf8",
                      display: "flex",
                      alignItems:
                        "center",
                      justifyContent:
                        "center",
                      fontWeight:
                        "700",
                      fontSize:
                        "20px",
                    }}
                  >
                    {post.userName?.charAt(
                      0
                    )}
                  </div>
                )}

                <div>
                  <h3
                    style={{
                      margin: 0,
                    }}
                  >
                    {post.userName ||
                      t("statsUser")}
                    {" "}
                    {getBadge(
                      post
                    )}
                    {" "}
                    {getPremium(
                      post
                    )}
                  </h3>

                  <div
                    style={{
                      color:
                        "#94a3b8",
                      fontSize:
                        "13px",
                      marginTop:
                        "4px",
                    }}
                  >
                    {post.category ||
                      "General"}
                  </div>
                </div>
              </div>

              {/* POST TEXT */}

              {post.text && (
                <p
                  style={{
                    marginTop: "12px",
                    lineHeight: "1.8",
                    fontSize: "15px",
                  }}
                >
                  {post.text}
                </p>
              )}

              {/* IMAGE */}

              {post.imageUrl && (
                <img
                  src={post.imageUrl}
                  alt={t("postImage")}
                  style={{
                    width: "100%",
                    marginTop: "16px",
                    borderRadius:
                      "18px",
                  }}
                />
              )}

              {/* ACCESSIBILITY NEEDS */}

              {post
                .accessibilityNeeds
                ?.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    flexWrap:
                      "wrap",
                    gap: "10px",
                    marginTop:
                      "16px",
                  }}
                >
                  {post.accessibilityNeeds.map(
                    (
                      need,
                      index
                    ) => (
                      <div
                        key={
                          index
                        }
                        style={{
                          background:
                            "#14532d",
                          padding:
                            "8px 12px",
                          borderRadius:
                            "12px",
                          fontSize:
                            "13px",
                        }}
                      >
                        ♿ {need}
                      </div>
                    )
                  )}
                </div>
              )}

              {/* ACCESSIBILITY TAGS */}

              {post.accessibilityTags &&
                post
                  .accessibilityTags
                  .length >
                  0 && (
                  <div
                    style={{
                      display:
                        "flex",
                      flexWrap:
                        "wrap",
                      gap: "10px",
                      marginTop:
                        "16px",
                    }}
                  >
                    {post.accessibilityTags.map(
                      (
                        tag,
                        index
                      ) => (
                        <div
                          key={
                            index
                          }
                          style={{
                            background:
                              "#1e3a8a",
                            padding:
                              "8px 12px",
                            borderRadius:
                              "12px",
                            fontSize:
                              "13px",
                          }}
                        >
                          {tag}
                        </div>
                      )
                    )}
                  </div>
                )}

              {/* STATS */}

              <div
                style={{
                  marginTop:
                    "18px",
                  display:
                    "flex",
                  gap: "16px",
                  color:
                    "#94a3b8",
                  fontSize:
                    "14px",
                }}
              >
                <span>
                  ❤️{" "}
                  {post.likes
                    ?.length ||
                    0}
                </span>

                <span>
                  💬{" "}
                  {post.comments
                    ?.length ||
                    0}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default SavedPosts;
