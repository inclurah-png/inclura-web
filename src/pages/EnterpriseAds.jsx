import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { addDoc, collection, getDocs, query, serverTimestamp, where } from "firebase/firestore";
import DashboardLayout from "../components/DashboardLayout";
import { auth, db } from "../firebase";

function EnterpriseAds() {
  const { t } = useTranslation();
  const [campaigns, setCampaigns] = useState([]);
  const [form, setForm] = useState({ title:"", description:"", budget:"" });
  const [message, setMessage] = useState("");

  async function loadCampaigns() {
    const user=auth.currentUser;
    if (!user) return;
    try {
      const snapshot=await getDocs(query(
        collection(db,"enterpriseCampaigns"),
        where("ownerId","==",user.uid)
      ));
      setCampaigns(snapshot.docs.map(d=>({id:d.id,...d.data()})));
    } catch(error) {
      console.error("Enterprise campaigns load failed:",error);
      setMessage(t("enterpriseAds.loadFailed", { defaultValue: "Enterprise campaign records could not be loaded." }));
    }
  }

  useEffect(()=>{loadCampaigns();},[]);

  async function createCampaign(event) {
    event.preventDefault();
    const user=auth.currentUser;
    if (!user) return;
    if (!form.title.trim() || Number(form.budget)<=0) {
      setMessage(t("enterpriseAds.validation", { defaultValue: "Enter a campaign title and a budget greater than zero." }));
      return;
    }
    try {
      await addDoc(collection(db,"enterpriseCampaigns"),{
        ownerId:user.uid,
        ownerEmail:user.email||"",
        title:form.title.trim(),
        description:form.description.trim(),
        budget:Number(form.budget),
        status:"pending",
        createdAt:serverTimestamp(),
        updatedAt:serverTimestamp(),
      });
      setForm({title:"",description:"",budget:""});
      setMessage(t("enterpriseAds.success", { defaultValue: "Enterprise campaign submitted." }));
      await loadCampaigns();
    } catch(error) {
      console.error("Enterprise campaign creation failed:",error);
      setMessage(t("enterpriseAds.createFailed", { defaultValue: "Campaign creation is not permitted for this account yet." }));
    }
  }

  return (
    <DashboardLayout>
      <main style={{color:"white",maxWidth:"1000px",margin:"0 auto"}}>
        <h1>🏢 {t("enterpriseAds.title", { defaultValue: "Enterprise Ads" })}</h1>
        <p style={{color:"#cbd5e1",lineHeight:1.6}}>
          {t("enterpriseAds.description", { defaultValue: "Create and review enterprise advertising campaigns from the connected Inclura workspace." })}
        </p>
        <form onSubmit={createCampaign} style={card}>
          <h2 style={{marginTop:0}}>➕ {t("enterpriseAds.createTitle", { defaultValue: "Create Enterprise Campaign" })}</h2>
          <input required placeholder={t("enterpriseAds.titlePlaceholder", { defaultValue: "Campaign title" })} value={form.title} onChange={e=>setForm({...form,title:e.target.value})} style={input}/>
          <textarea placeholder={t("enterpriseAds.descriptionPlaceholder", { defaultValue: "Campaign description" })} value={form.description} onChange={e=>setForm({...form,description:e.target.value})} style={{...input,minHeight:"90px",marginTop:"10px"}}/>
          <input required type="number" min="1" placeholder={t("enterpriseAds.budgetPlaceholder", { defaultValue: "Campaign budget" })} value={form.budget} onChange={e=>setForm({...form,budget:e.target.value})} style={{...input,marginTop:"10px"}}/>
          <button type="submit" style={button}>{t("enterpriseAds.submit", { defaultValue: "Submit campaign" })}</button>
          {message&&<p role="status" style={{color:"#cbd5e1"}}>{message}</p>}
        </form>
        <section style={{marginTop:"24px"}}>
          <h2>📢 {t("enterpriseAds.submitted", { defaultValue: "Submitted campaigns" })}</h2>
          {campaigns.length===0?<div style={card}><p style={{color:"#cbd5e1"}}>{t("enterpriseAds.empty", { defaultValue: "No enterprise campaigns have been submitted yet." })}</p></div>:
            campaigns.map(c=><article key={c.id} style={card}><h3 style={{marginTop:0}}>{c.title}</h3><p style={{color:"#cbd5e1"}}>{c.description}</p><div>{t("enterpriseAds.status", { defaultValue: "Status:" })} <strong>{c.status||"pending"}</strong> · {t("enterpriseAds.budget", { defaultValue: "Budget:" })} {Number(c.budget||0).toLocaleString()}</div></article>)}
        </section>
      </main>
    </DashboardLayout>
  );
}
const card={background:"#0f172a",padding:"24px",borderRadius:"20px",marginBottom:"20px",border:"1px solid #334155"};
const input={width:"100%",boxSizing:"border-box",background:"#111827",color:"white",border:"1px solid #334155",borderRadius:"10px",padding:"11px"};
const button={background:"#38bdf8",color:"#020617",border:"none",borderRadius:"10px",padding:"12px 18px",fontWeight:"800",cursor:"pointer",marginTop:"12px"};
export default EnterpriseAds;
