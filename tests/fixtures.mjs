// Hand-translated from Amped 2's www/blank_model.drawio (see docs/AMPED2-REFERENCE.md's
// closing note): one domain (Facility), one class (Workplace), two field rows — one
// pk/required/string (exercises key + required + datatype parsing), one plain-datatype-only
// (exercises the no-modifiers-except-type path).
export const FACILITY_WORKPLACE_DRAWIO = `<mxfile host="test" compressed="false" version="1.0" type="device">
  <diagram id="page1" name="Template">
    <mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="850" pageHeight="1100" math="0" shadow="0">
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
        <mxCell id="d1" value="Facility&#xa;fac: urn:facility:" style="swimlane;rounded=0;startSize=40;fontSize=12;" parent="1" vertex="1">
          <mxGeometry x="10" y="20" width="390" height="200" as="geometry" />
        </mxCell>
        <mxCell id="cl1" value="Workplace" style="shape=table;startSize=30;container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;rowLines=1;fontStyle=1;align=center;resizeLast=1;rounded=0;" parent="d1" vertex="1">
          <mxGeometry x="70" y="40" width="250" height="105" as="geometry" />
        </mxCell>
        <mxCell id="r1" value="" style="shape=partialRectangle;collapsible=0;dropTarget=0;pointerEvents=0;fillColor=none;top=0;left=0;bottom=1;right=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;rounded=0;align=left;" parent="cl1" vertex="1">
          <mxGeometry y="30" width="250" height="35" as="geometry" />
        </mxCell>
        <mxCell id="f1" value="facility id (pk, required, string)" style="shape=partialRectangle;connectable=0;fillColor=none;top=0;left=0;bottom=0;right=0;fontStyle=0;overflow=hidden;rounded=0;align=left;" parent="r1" vertex="1">
          <mxGeometry width="250" height="35" as="geometry" />
        </mxCell>
        <mxCell id="r2" value="" style="shape=partialRectangle;collapsible=0;dropTarget=0;pointerEvents=0;fillColor=none;top=0;left=0;bottom=0;right=0;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;rounded=0;" parent="cl1" vertex="1">
          <mxGeometry y="65" width="250" height="35" as="geometry" />
        </mxCell>
        <mxCell id="f2" value="record date (date)" style="shape=partialRectangle;connectable=0;fillColor=none;top=0;left=0;bottom=0;right=0;editable=1;overflow=hidden;rounded=0;align=left;" parent="r2" vertex="1">
          <mxGeometry width="250" height="35" as="geometry" />
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
`;

// A second domain (Geo/Address) plus a subClassOf edge, an object property with a
// subPropertyOf annotation, and a floating default-graph class (Person, parent="1") — exercises
// cross-domain object properties, the default-graph path, and edge/edgeLabel parsing.
export const TWO_DOMAIN_DRAWIO = `<mxfile host="test" compressed="false" version="1.0" type="device">
  <diagram id="page1" name="Template">
    <mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="850" pageHeight="1100" math="0" shadow="0">
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
        <mxCell id="d1" value="Facility&#xa;fac: urn:facility:" style="swimlane;rounded=0;startSize=40;fontSize=12;" parent="1" vertex="1">
          <mxGeometry x="10" y="20" width="390" height="710" as="geometry" />
        </mxCell>
        <mxCell id="cl1" value="Workplace" style="shape=table;startSize=30;container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;rowLines=1;fontStyle=1;align=center;resizeLast=1;rounded=0;" parent="d1" vertex="1">
          <mxGeometry x="70" y="170" width="250" height="105" as="geometry" />
        </mxCell>
        <mxCell id="cl2" value="Administrative Office" style="shape=table;startSize=30;container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;rowLines=1;fontStyle=1;align=center;resizeLast=1;rounded=0;" parent="d1" vertex="1">
          <mxGeometry x="70" y="380" width="250" height="70" as="geometry" />
        </mxCell>
        <mxCell id="e1" style="edgeStyle=orthogonalEdgeStyle;curved=1;orthogonalLoop=1;jettySize=auto;html=1;fontSize=12;endArrow=block;endFill=0;" parent="d1" source="cl2" target="cl1" edge="1">
          <mxGeometry relative="1" as="geometry" />
        </mxCell>
        <mxCell id="d2" value="Geo&#xa;geo: urn:geo:" style="swimlane;rounded=0;startSize=40;" parent="1" vertex="1">
          <mxGeometry x="430" y="20" width="360" height="370" as="geometry" />
        </mxCell>
        <mxCell id="cl3" value="Address" style="shape=table;startSize=30;container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;rowLines=1;fontStyle=1;align=center;resizeLast=1;rounded=0;" parent="d2" vertex="1">
          <mxGeometry x="55" y="190" width="250" height="105" as="geometry" />
        </mxCell>
        <mxCell id="e2" style="edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;curved=1;strokeColor=#000000;" parent="1" source="cl1" target="cl3" edge="1">
          <mxGeometry relative="1" as="geometry" />
        </mxCell>
        <mxCell id="el1" value="has address&lt;br&gt;subPropertyOf fac:has-location" style="edgeLabel;html=1;align=center;verticalAlign=middle;resizable=0;points=[];rounded=0;" parent="e2" vertex="1" connectable="0">
          <mxGeometry x="-0.436" y="-1" relative="1" as="geometry" />
        </mxCell>
        <mxCell id="e3" style="edgeStyle=orthogonalEdgeStyle;curved=1;orthogonalLoop=1;jettySize=auto;html=1;fontSize=12;endArrow=block;endFill=0;" parent="1" source="cl1" target="cl2" edge="1">
          <mxGeometry relative="1" as="geometry" />
        </mxCell>
        <mxCell id="el3" value="oversees" style="edgeLabel;html=1;align=center;verticalAlign=middle;resizable=0;points=[];" parent="e3" vertex="1" connectable="0">
          <mxGeometry x="-0.4" y="-1" relative="1" as="geometry" />
        </mxCell>
        <mxCell id="cl4" value="Person" style="shape=table;startSize=30;container=1;collapsible=1;childLayout=tableLayout;fixedRows=1;rowLines=1;fontStyle=1;align=center;resizeLast=1;rounded=0;" parent="1" vertex="1">
          <mxGeometry x="90" y="960" width="250" height="75" as="geometry" />
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
`;
