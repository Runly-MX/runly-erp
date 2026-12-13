import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {Button,PasswordField,SelectField,PageHeader} from '@runly/ui';
import {Toaster} from 'sonner';
import AiSettingsScreen from '../../../apps/desktop/src/modules/runly.core/screens/AiSettingsScreen.jsx';
import './style.css';
function App(){const [session,setSession]=useState(null),[role,setRole]=useState('instance'),[password,setPassword]=useState('synthetic-lab-only');
 const login=async()=>{const r=await fetch('/fixture-api/fixture/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role,password})});const s=await r.json();if(!r.ok)throw new Error('Login fixture rejected');window.fixtureSession=s;window.fixtureCompany=s.user.id;setSession(s);};
 return session?<><AiSettingsScreen/><Toaster/></>:<main className="mx-auto max-w-lg space-y-4 p-6"><PageHeader title="Laboratorio sintético" description="Inicio local con JWT real; no utiliza cuentas empresariales ni Supabase GoTrue."/><SelectField label="Identidad" value={role} onValueChange={setRole} options={[{value:'instance',label:'Administrador de instancia'},{value:'company',label:'Administrador de empresa'}]}/><PasswordField label="Contraseña de laboratorio" value={password} onChange={e=>setPassword(e.target.value)}/><Button onClick={login}>Iniciar sesión local</Button></main>;
}
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
window.fixtureQueryClient=client;
createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><BrowserRouter><App/></BrowserRouter></QueryClientProvider>);
