ALTER TABLE gs_fleet_rates ADD COLUMN is_demo boolean NOT NULL DEFAULT false;

INSERT INTO gs_fleet_rates(owner_id,equipment_id,name,category,unit,unit_cents,active,is_demo) VALUES
('admin','g1','Tadano TS 300','Hidráulico','Diária',150000,true,true),
('admin','g7','XCMG 25K5','Hidráulico','Diária',140000,true,true),
('admin','g8','Tadano TG 500','Hidráulico','Diária',220000,true,true),
('admin','g9','XCMG 70KI','Hidráulico','Diária',320000,true,true),
('admin','g10','Grove GMK 5165','Hidráulico','Diária',650000,true,true),
('admin','g4','Liebherr LTM 1220','Hidráulico','Diária',850000,true,true),
('admin','g2','MD 43507','Articulado','Diária',95000,true,true),
('admin','g11','MD 45007','Articulado','Diária',100000,true,true),
('admin','g12','MD 510','Articulado','Diária',110000,true,true),
('admin','g13','Luna 57608','Articulado','Diária',120000,true,true),
('admin','g14','Luna 62608','Articulado','Diária',130000,true,true),
('admin','g15','ING 120.500 FLY JIB','Biarticulado','Diária',280000,true,true),
('admin','g5','PK 100002 FLY JIB','Biarticulado','Diária',240000,true,true),
('admin','g3','HYVA HC 801 FLY JIB','Biarticulado','Diária',210000,true,true),
('admin','g16','Carga seca 12 m','Carreta','Diária',100000,true,true),
('admin','g17','Carga seca 15 m','Carreta','Diária',120000,true,true),
('admin','g18','Carga seca 4 eixos','Carreta','Diária',160000,true,true),
('admin','g19','Carreta porta-contêiner','Carreta','Diária',140000,true,true),
('admin','g20','Extensiva 26 m','Carreta','Diária',240000,true,true),
('admin','g6','Carreta prancha','Carreta','Diária',200000,true,true)
ON CONFLICT(owner_id,equipment_id) DO NOTHING;
