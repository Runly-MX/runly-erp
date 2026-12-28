import { useNavigate } from 'react-router-dom'
import { LayoutGrid } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, Button } from '@runly/ui'
import PosModifiersTab from '../components/PosModifiersTab.jsx'
import StationsTab from './StationsTab.jsx'

// Everything that only matters for table service. None of it is required to
// operate: tables can be created from Mesas and the floor plan is optional.
export default function RestaurantAdmin({ onEditOutlets }) {
  const navigate = useNavigate()
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Mesas</CardTitle>
          <CardDescription>Se crean con un nombre y su capacidad desde la pantalla de Mesas; no necesitas un plano.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={() => navigate('/app/m/runly.pos/pos/tables')}>Ir a Mesas</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Mesas y preparación</CardTitle>
          <CardDescription>Pantalla de cocina, impresión de comandas, estación por defecto y cobro en mesa se definen en cada sucursal.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={onEditOutlets}>Editar sucursales</Button>
        </CardContent>
      </Card>
      <StationsTab />
      <PosModifiersTab />
      <Card>
        <CardHeader>
          <CardTitle>Plano del salón (opcional)</CardTitle>
          <CardDescription>Dibuja tu salón si quieres verlo como plano. No hace falta para tomar pedidos ni cobrar.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={() => navigate('/app/m/runly.pos/pos/admin/planos')}><LayoutGrid size={16} />Editor de planos</Button>
        </CardContent>
      </Card>
    </div>
  )
}
