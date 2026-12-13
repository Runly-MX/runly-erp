import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import ResultSetCard from '../../../apps/desktop/src/app/home/ResultSetCard.jsx';
import './style.css';
const config=await(await fetch('/fixture-config')).json();
createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><main className="mx-auto max-w-3xl p-3"><ResultSetCard resultSetId={config.id} conversationId={config.conversationId}/></main></QueryClientProvider>);
